import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { BRANDS, LEAD_STATUS } from '../../server/src/constants/index.js';
import { createApp } from '../src/app.js';
import { parseKeys } from '../src/auth.js';
import { createCrm } from '../src/crm.js';

const KEY = 'k'.repeat(64);
const ID = '65f000000000000000000001';
const OWNER = {
  _id: '65f0000000000000000000aa',
  name: 'Palak',
  email: 'Palak@example.test',
  role: 'employee',
  isActive: true,
};
const PRIVATE = {
  gstNumber: '24ABCDE1234F1Z5',
  panNumber: 'ABCDE1234F',
  address: { city: 'Surat' },
  user: { email: 'portal@example.test' },
};
const CLIENT = {
  _id: ID,
  clientId: 'RE-AG-2026-001',
  companyName: 'Asha Co',
  contactPerson: 'Asha',
  email: 'asha@example.test',
  phone: '9876543210',
  brand: 'aghori',
  status: 'active',
  createdAt: '2026-12-25T00:00:00.000Z',
  ...PRIVATE,
  convertedFrom: {
    _id: ID,
    name: 'Asha',
    email: 'asha@example.test',
    source: 'referral',
    status: 'won',
  },
  notes: Array.from({ length: 7 }, (_, i) => ({
    text: `note ${i + 1}`,
    createdBy: { name: 'Palak', email: 'x' },
    createdAt: 'd',
  })),
};
const LEAD = {
  _id: ID,
  clientId: 'RE-AG-2026-001',
  name: 'Asha',
  company: 'Asha Co',
  email: 'asha@example.test',
  phone: '9876543210',
  brand: 'aghori',
  source: 'referral',
  status: 'new',
  lostReason: null,
  followUpDate: null,
  isRead: false,
  assignedTo: { _id: OWNER._id, name: 'Palak', email: OWNER.email },
  notes: [{ text: 'old' }, { text: 'latest' }],
  createdAt: 'd',
};
const NEW_LEAD = { name: 'Asha', email: 'asha@example.test', phone: '9876543210', brand: 'aghori' };
const PAGE = { page: 1, limit: 10, total: 1, pages: 1, hasNextPage: false, hasPrevPage: false };

const listen = async (t, server) => {
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
};

// A stand-in CRM over real HTTP. `answers` replaces a route's reply; every request it gets is kept in `seen`.
async function start(t, answers = {}) {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  const seen = [];
  const replies = {
    'POST /api/auth/login': () => [200, { data: { accessToken: 'token', user: { role: 'hr' } } }],
    'GET /api/users': () => [200, { data: { users: [OWNER] } }],
    'GET /api/clients': () => [200, { data: [CLIENT], pagination: PAGE }],
    [`GET /api/clients/${ID}`]: () => [200, { data: { client: CLIENT } }],
    'GET /api/leads': () => [200, { data: [LEAD], pagination: PAGE }],
    'POST /api/leads': () => [201, { data: { lead: { ...LEAD, assignedTo: OWNER._id } } }],
    [`PATCH /api/leads/${ID}`]: () => [200, { data: { lead: { ...LEAD, status: 'contacted' } } }],
    ...answers,
  };
  const crmServer = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const { pathname, searchParams } = new URL(req.url, 'http://crm');
    const route = `${req.method} ${pathname}`;
    seen.push({
      route,
      query: Object.fromEntries(searchParams),
      body: text && JSON.parse(text),
      auth: req.headers.authorization,
    });
    const [status, json] = replies[route]?.(seen) ?? [404, { message: 'No such route' }];
    if (status === 'hang up') return req.socket.destroy();
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(json));
  }).listen(0, '127.0.0.1');

  const app = createApp({
    crm: createCrm({ url: await listen(t, crmServer), email: 'mcp@example.test', password: 'pw' }),
    leadOwnerEmail: 'palak@example.test',
    keys: parseKeys(`faizal:${KEY}`),
  });
  const url = await listen(t, app.listen(0, '127.0.0.1'));
  const client = new Client(
    { name: 'test', version: '1.0.0' },
    { versionNegotiation: { mode: 'auto' } },
  );
  const headers = { Authorization: `Bearer ${KEY}` };
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers } }),
  );
  t.after(() => client.close());

  const call = async (name, args = {}) => {
    const { content, isError } = await client.callTool({ name, arguments: args });
    return isError ? { error: content[0].text } : JSON.parse(content[0].text);
  };
  return { call, client, seen, sent: (route) => seen.filter((r) => r.route === route) };
}

test('the five tools are offered, strict and labelled read or write', async (t) => {
  const { client } = await start(t);
  const { tools } = await client.listTools();
  assert.deepEqual(Object.fromEntries(tools.map((x) => [x.name, x.annotations.readOnlyHint])), {
    search_clients: true,
    get_client: true,
    list_leads: true,
    create_lead: false,
    update_lead_status: false,
  });
  for (const x of tools) {
    assert.equal(x.inputSchema.additionalProperties, false);
    assert.ok(x.description.length > 40);
  }
  assert.equal(
    tools.find((x) => x.name === 'update_lead_status').annotations.destructiveHint,
    true,
  );
});

test('ventures and statuses match the CRM', async (t) => {
  const { client } = await start(t);
  const { tools } = await client.listTools();
  const { brand, status } = tools.find((x) => x.name === 'list_leads').inputSchema.properties;
  assert.deepEqual([...brand.enum].sort(), [...BRANDS].sort());
  assert.deepEqual([...status.enum].sort(), Object.values(LEAD_STATUS).sort());
});

test('search_clients', async (t) => {
  const { call, sent } = await start(t);
  const out = await call('search_clients', {
    search: ' asha ',
    status: 'active',
    brand: 'aghori',
    page: 2,
    limit: 25,
  });
  assert.deepEqual(sent('GET /api/clients')[0].query, {
    search: 'asha',
    status: 'active',
    brand: 'aghori',
    page: '2',
    limit: '25',
  });
  assert.equal(sent('GET /api/clients')[0].auth, 'Bearer token');
  assert.equal(out.clients[0].companyName, 'Asha Co');
  assert.equal(out.total, 1);
  assert.doesNotMatch(JSON.stringify(out), /24ABCDE|ABCDE1234F|Surat|portal@/);

  await call('search_clients');
  assert.deepEqual(sent('GET /api/clients')[1].query, { page: '1', limit: '10' });
  for (const bad of [
    { limit: 26 },
    { page: 0 },
    { status: 'gone' },
    { brand: 'x' },
    { deleted: 'true' },
  ]) {
    assert.match((await call('search_clients', bad)).error, /Invalid arguments/);
  }
  assert.equal(sent('GET /api/clients').length, 2);
});

test('get_client', async (t) => {
  const { call, seen } = await start(t);
  const out = await call('get_client', { id: ID });
  assert.deepEqual(
    out.latestNotes.map((n) => n.text),
    ['note 7', 'note 6', 'note 5', 'note 4', 'note 3'],
  );
  assert.deepEqual(out.lead, { id: ID, name: 'Asha', source: 'referral', status: 'won' });
  assert.doesNotMatch(JSON.stringify(out), /24ABCDE|ABCDE1234F|Surat|portal@/);

  const before = seen.length;
  for (const id of ['../users', `${ID}/x`, 'RE-AG-2026-001', '', undefined]) {
    assert.match((await call('get_client', { id })).error, /Invalid arguments/);
  }
  assert.equal(seen.length, before);
});

test('list_leads', async (t) => {
  const { call, sent } = await start(t);
  const out = await call('list_leads', {
    search: '98765',
    status: 'new',
    source: 'referral',
    limit: 5,
  });
  assert.deepEqual(sent('GET /api/leads')[0].query, {
    search: '98765',
    status: 'new',
    source: 'referral',
    page: '1',
    limit: '5',
  });
  assert.equal(out.leads[0].assignedTo, 'Palak');
  assert.equal(out.leads[0].latestNote, 'latest');
  for (const bad of [{ limit: 500 }, { status: 'open' }, { source: 'tv' }, { assignedTo: ID }]) {
    assert.match((await call('list_leads', bad)).error, /Invalid arguments/);
  }
});

test('create_lead assigns the lead to the default owner', async (t) => {
  const { call, sent } = await start(t);
  const followUpDate = '2027-01-05T11:00:00+05:30';
  const out = await call('create_lead', {
    ...NEW_LEAD,
    company: 'Asha Co',
    note: 'Call back',
    followUpDate,
  });
  assert.deepEqual(sent('POST /api/leads')[0].body, {
    ...NEW_LEAD,
    company: 'Asha Co',
    followUpDate,
    assignedTo: OWNER._id,
    notes: [{ text: 'Call back' }],
  });
  assert.equal(out.assignedTo, 'Palak');

  const { brand: _brand, ...noBrand } = NEW_LEAD;
  for (const bad of [
    noBrand,
    { ...NEW_LEAD, email: 'nope' },
    { ...NEW_LEAD, name: ' A ' },
    { ...NEW_LEAD, followUpDate: '2027-01-05' },
    { ...NEW_LEAD, status: 'won' },
    { ...NEW_LEAD, assignedTo: ID },
  ]) {
    assert.match((await call('create_lead', bad)).error, /Invalid arguments/);
  }
  assert.equal(sent('POST /api/leads').length, 1);
});

test('create_lead stops when the default owner has no active account', async (t) => {
  for (const users of [
    [],
    [{ ...OWNER, isActive: false }],
    [{ ...OWNER, email: 'other@example.test' }],
  ]) {
    const { call, sent } = await start(t, { 'GET /api/users': () => [200, { data: { users } }] });
    assert.match((await call('create_lead', NEW_LEAD)).error, /wasn't created/);
    assert.equal(sent('POST /api/leads').length, 0);
  }
});

test('update_lead_status', async (t) => {
  const { call, sent } = await start(t);
  const route = `PATCH /api/leads/${ID}`;
  assert.equal(
    (await call('update_lead_status', { id: ID, status: 'contacted' })).status,
    'contacted',
  );
  await call('update_lead_status', { id: ID, status: 'lost', lostReason: 'Budget' });
  assert.deepEqual(
    sent(route).map((r) => r.body),
    [{ status: 'contacted' }, { status: 'lost', lostReason: 'Budget' }],
  );
  for (const bad of [
    { id: ID, status: 'won' },
    { id: ID, status: 'lost' },
    { id: ID, status: 'lost', lostReason: '  ' },
    { id: ID, status: 'contacted', lostReason: 'Budget' },
    { id: 'bulk', status: 'contacted' },
    { id: [ID, ID], status: 'contacted' },
  ]) {
    assert.match((await call('update_lead_status', bad)).error, /Invalid arguments/);
  }
  assert.equal(sent(route).length, 2);
});

test("the CRM's refusals reach the user, its internals do not", async (t) => {
  const stack = 'Error at /root/crm/server/src/secret.js';
  const { call } = await start(t, {
    'POST /api/leads': () => [
      400,
      {
        message: 'Validation failed',
        errors: [{ field: 'phone', message: 'Please enter a valid phone number' }],
        stack,
      },
    ],
    [`PATCH /api/leads/${ID}`]: () => [404, { message: 'Lead not found', stack }],
    'GET /api/leads': () => [500, { message: 'connect ECONNREFUSED 10.0.0.5', stack }],
  });
  assert.equal(
    (await call('create_lead', NEW_LEAD)).error,
    'Validation failed - phone: Please enter a valid phone number',
  );
  assert.equal(
    (await call('update_lead_status', { id: ID, status: 'contacted' })).error,
    'Lead not found',
  );
  assert.equal(
    (await call('list_leads')).error,
    'The CRM had a problem with this request. Try again later.',
  );
});

test('a lost connection warns that a write may have been saved, and is never retried', async (t) => {
  const { call, sent } = await start(t, {
    'POST /api/leads': () => ['hang up'],
    'GET /api/leads': () => ['hang up'],
  });
  assert.match((await call('create_lead', NEW_LEAD)).error, /may or may not have been saved/);
  assert.equal(sent('POST /api/leads').length, 1);
  assert.equal((await call('list_leads')).error, "The CRM didn't answer. Try again in a minute.");
});

test('an expired login is renewed once, and calls share a login', async (t) => {
  const expired = [401, { message: 'Access token expired' }];
  const first = await start(t, {
    'POST /api/leads': (seen) =>
      seen.filter((r) => r.route === 'POST /api/leads').length === 1
        ? expired
        : [201, { data: { lead: LEAD } }],
  });
  assert.equal((await first.call('create_lead', NEW_LEAD)).id, ID);
  assert.equal(first.sent('POST /api/auth/login').length, 2);

  const shared = await start(t);
  await Promise.all([1, 2, 3].map(() => shared.call('list_leads')));
  assert.equal(shared.sent('POST /api/auth/login').length, 1);

  const refused = await start(t, { 'GET /api/leads': () => expired });
  assert.match((await refused.call('list_leads')).error, /had a problem/);
  assert.equal(refused.sent('GET /api/leads').length, 2);
});

test('a wrong service password is reported without details, and tried again on the next call', async (t) => {
  let ok = false;
  const { call } = await start(t, {
    'POST /api/auth/login': () =>
      ok
        ? [200, { data: { accessToken: 'token', user: { role: 'hr' } } }]
        : [401, { message: 'Invalid email or password' }],
  });
  assert.match((await call('list_leads')).error, /couldn't log in to the CRM/);
  ok = true;
  assert.equal((await call('list_leads')).total, 1);
});
