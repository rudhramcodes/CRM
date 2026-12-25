// npm run local: a throwaway CRM with sample data, and this server on top, for trying the tools by hand.
// The CRM runs from a git export, so server/.env (real database and email keys) isn't there to be read.
import { execSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const [mongoPort, crmPort, mcpPort] = [27099, 3098, 3100];
const crmUrl = `http://127.0.0.1:${crmPort}`;
const password = `Aa1-${randomUUID()}`; // the CRM listens on the whole network, so not a guessable one
const mcpKey = 'local-test-only-key-local-test-only-key'; // opens nothing but this sample data

if (!existsSync(join(repo, 'server/node_modules')))
  throw new Error('Run npm install in server/ first');
for (const port of [mongoPort, crmPort, mcpPort]) {
  const busy = await new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
  });
  if (busy) {
    console.error(`Port ${port} is already in use. Is another copy still running?`);
    process.exit(1);
  }
}
const dir = mkdtempSync(join(tmpdir(), 'crm-mcp-local-'));
const children = [];
const stop = (code = 0) => {
  children.forEach((child) => child.kill());
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(code);
};
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());

const run = (name, command, args, options) => {
  const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'inherit'], ...options });
  child.on('error', (err) => {
    console.error(`${name}: ${err.message}`);
    stop(1);
  });
  child.on('exit', (code) => {
    console.error(`${name} stopped unexpectedly (${code})`);
    stop(1);
  });
  children.push(child);
};
const until = async (check) => {
  for (let i = 0; i < 60; i++) {
    if (await check().catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Took too long to start');
};
const api = async (path, body, token) => {
  const res = await fetch(`${crmUrl}/api${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path}: ${json.message}`);
  return json.data;
};

try {
  execSync(`git archive HEAD server | tar -x -C "${dir}"`, { cwd: repo });
  symlinkSync(join(repo, 'server/node_modules'), join(dir, 'server/node_modules'));
  execSync(`mkdir "${dir}/db"`);
  const { PATH } = process.env;

  run('MongoDB', 'mongod', [
    '--dbpath',
    join(dir, 'db'),
    '--port',
    mongoPort,
    '--bind_ip',
    '127.0.0.1',
  ]);
  run('CRM', 'node', ['src/server.js'], {
    cwd: join(dir, 'server'),
    env: {
      PATH,
      HOME: dir,
      NODE_ENV: 'development',
      PORT: crmPort,
      MONGODB_URI: `mongodb://127.0.0.1:${mongoPort}/crm_mcp_local`,
      JWT_SECRET: randomUUID(),
      JWT_REFRESH_SECRET: randomUUID(),
      SEED_EMAIL: 'admin@example.test',
      SEED_PASSWORD: password,
      SEED_NAME: 'Local Admin',
    },
  });
  await until(async () => (await fetch(`${crmUrl}/api/health`)).ok);

  const { accessToken } = await api('/auth/login', { email: 'admin@example.test', password });
  await api(
    '/users',
    { name: 'Claude Service', email: 'mcp@example.test', role: 'hr', password },
    accessToken,
  );
  await api(
    '/users',
    { name: 'Palak (test)', email: 'palak@example.test', role: 'employee', password },
    accessToken,
  );
  for (const lead of [
    {
      name: 'Asha Mehta',
      email: 'asha@example.test',
      phone: '9876500001',
      brand: 'aghori',
      company: 'Asha Studio',
      source: 'referral',
    },
    {
      name: 'Ravi Kumar',
      email: 'ravi@example.test',
      phone: '9876500002',
      brand: 'damrru',
      source: 'instagram',
      status: 'contacted',
    },
    {
      name: 'Neha Shah',
      email: 'neha@example.test',
      phone: '9876500003',
      brand: 'panigrahna',
      company: 'Shah Events',
      source: 'website',
    },
  ])
    await api('/leads', lead, accessToken);

  run('MCP server', 'node', ['src/index.js'], {
    cwd: join(repo, 'mcp-server'),
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      PATH,
      PORT: mcpPort,
      CRM_API_URL: crmUrl,
      CRM_EMAIL: 'mcp@example.test',
      CRM_PASSWORD: password,
      LEAD_OWNER_EMAIL: 'palak@example.test',
      MCP_API_KEYS: `local:${mcpKey}`,
    },
  });
  await until(async () => (await fetch(`http://127.0.0.1:${mcpPort}/health`)).ok);
  console.log(`\nReady, with 3 sample leads. Press Ctrl+C to stop and erase it all.\n
claude mcp add --transport http crm-local http://127.0.0.1:${mcpPort}/mcp --header "Authorization: Bearer ${mcpKey}"\n`);
} catch (err) {
  console.error(err.message);
  stop(1);
}
