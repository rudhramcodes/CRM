import assert from 'node:assert/strict';
import { request } from 'node:http';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { parseKeys } from '../src/auth.js';
import { createCrm, CrmError } from '../src/crm.js';

const PALAK = 'p'.repeat(64);
const ASHIF = 'a'.repeat(64);
const LEAD_ID = '65f000000000000000000001';
const lead = { name: 'Asha Secret', email: 'asha@example.test', phone: '9876543210', brand: 'aghori' };

const fakeCrm = async (method, path) => {
  if (path === '/users') return { data: { users: [{ _id: 'u1', name: 'Palak', email: 'palak@example.test', role: 'employee' }] } };
  if (method === 'POST') return { data: { lead: { _id: LEAD_ID, ...lead } } };
  if (method === 'PATCH') throw new CrmError('Lead not found');
  return { data: [], pagination: { page: 1, pages: 0, total: 0 } };
};

// node:http, because fetch won't send a chosen Host header.
async function start(t, crm = fakeCrm) {
  const app = createApp({
    crm,
    leadOwnerEmail: 'palak@example.test',
    keys: parseKeys(`palak:${PALAK},ashif:${ASHIF}`),
    publicHost: 'mcp.example.test',
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  return ({ key, headers = {}, body = { jsonrpc: '2.0', id: 1, method: 'tools/list' }, path = '/mcp', method = 'POST' } = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          port: server.address().port,
          host: '127.0.0.1',
          path,
          method,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            ...(key && { Authorization: `Bearer ${key}` }),
            ...headers,
          },
        },
        async (res) => {
          let text = '';
          for await (const chunk of res) text += chunk;
          resolve({ status: res.statusCode, headers: res.headers, text });
        },
      );
      req.on('error', reject);
      if (method === 'GET') return req.end();
      req.end(typeof body === 'string' ? body : JSON.stringify(body));
    });
}

const call = (name, args) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

test('/mcp needs a valid key', async (t) => {
  const send = await start(t);
  for (const key of [undefined, 'wrong', 'p'.repeat(63), `${PALAK}x`, PALAK.toUpperCase()]) {
    const res = await send({ key });
    assert.equal(res.status, 401);
    assert.doesNotMatch(res.text, /search_clients/);
  }
  assert.equal((await send({ headers: { Authorization: `Basic ${PALAK}` } })).status, 401);
  assert.equal((await send({ method: 'GET' })).status, 401);
  assert.equal((await send({ path: `/mcp?key=${PALAK}` })).status, 401);
  for (const key of [PALAK, ASHIF]) {
    const res = await send({ key });
    assert.equal(res.status, 200);
    assert.match(res.text, /search_clients/);
  }
});

test('/health is open and says nothing else', async (t) => {
  const send = await start(t);
  const res = await send({ path: '/health', method: 'GET' });
  assert.equal(res.status, 200);
  assert.equal(res.text, '{"status":"ok"}');
  assert.equal(res.headers['x-powered-by'], undefined);
});

test('only our Host and known Origins get in', async (t) => {
  const send = await start(t);
  const status = async (headers) => (await send({ key: PALAK, headers })).status;
  assert.equal(await status({ Host: 'mcp.example.test' }), 200);
  assert.equal(await status({ Host: 'evil.test' }), 403);
  assert.equal(await status({ Origin: 'https://claude.ai' }), 200);
  assert.equal(await status({ Origin: 'https://evil.test' }), 403);
  assert.equal(await status({ Origin: 'https://claude.ai.evil.test' }), 403);
});

test('broken requests get no stack trace', async (t) => {
  const send = await start(t);
  for (const body of ['{bad', JSON.stringify({ x: 'x'.repeat(200_000) })]) {
    const res = await send({ key: PALAK, body });
    assert.ok(res.status >= 400 && res.status < 500);
    assert.doesNotMatch(res.text, /\.js|node_modules|SyntaxError/);
  }
});

test('one request cannot carry many calls', async (t) => {
  const send = await start(t);
  const res = await send({ key: PALAK, body: [call('list_leads', {}), call('list_leads', {})] });
  assert.equal(res.status, 400);
});

test('each key has its own limit', async (t) => {
  const send = await start(t);
  const statuses = await Promise.all(Array.from({ length: 61 }, () => send({ key: PALAK }).then((r) => r.status)));
  assert.equal(statuses.filter((s) => s === 200).length, 60);
  assert.equal(statuses.filter((s) => s === 429).length, 1);
  assert.equal((await send({ key: ASHIF })).status, 200);
});

test('writes are logged with who, what and which record, and no personal details', async (t) => {
  const send = await start(t);
  const log = t.mock.method(console, 'log', () => {});
  await send({ key: PALAK, body: call('create_lead', { ...lead, note: 'private note' }) });
  await send({ key: ASHIF, body: call('update_lead_status', { id: LEAD_ID, status: 'contacted' }) });
  await send({ key: PALAK, body: call('list_leads', { search: 'asha' }) });
  const lines = log.mock.calls.map((c) => c.arguments[0]);
  assert.deepEqual(
    lines.map((line) => ({ ...JSON.parse(line), time: undefined })),
    [
      { time: undefined, caller: 'palak', tool: 'create_lead', recordId: LEAD_ID, result: 'ok' },
      { time: undefined, caller: 'ashif', tool: 'update_lead_status', recordId: LEAD_ID, result: 'failed' },
    ],
  );
});

test('unexpected errors stay on the server', async (t) => {
  const send = await start(t, async () => {
    throw new Error('mongodb://secret');
  });
  t.mock.method(console, 'error', () => {});
  const res = await send({ key: PALAK, body: call('list_leads', {}) });
  assert.match(res.text, /Something went wrong/);
  assert.doesNotMatch(res.text, /secret/);
});

test('an admin account is refused as the service account', async (t) => {
  t.mock.method(console, 'error', () => {});
  for (const role of ['admin', 'super_admin']) {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { accessToken: 'x', user: { role } } }));
    await assert.rejects(createCrm({ url: 'http://crm.test', email: 'a', password: 'b' })('GET', '/leads'), /isn't allowed/);
  }
});

test('bad key settings stop the server without printing a key', () => {
  for (const value of [PALAK, 'palak:short', `${PALAK}:palak`, `palak:${PALAK},`, `palak:${PALAK},ashif:${PALAK}`, `palak:${PALAK},palak:${ASHIF}`]) {
    assert.throws(
      () => parseKeys(value),
      (err) => !err.message.includes(PALAK) && err.message.includes('MCP_API_KEYS'),
    );
  }
});
