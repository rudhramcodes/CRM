import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { parseKeys } from './auth.js';
import { createCrm } from './crm.js';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const REQUIRED = ['CRM_API_URL', 'CRM_EMAIL', 'CRM_PASSWORD', 'LEAD_OWNER_EMAIL', 'MCP_API_KEYS'];
const missing = REQUIRED.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`Missing in mcp-server/.env: ${missing.join(', ')}`);
  process.exit(1);
}

const { CRM_API_URL, CRM_EMAIL, CRM_PASSWORD, LEAD_OWNER_EMAIL, MCP_API_KEYS, PUBLIC_HOST, PORT = '3100' } = process.env;

let keys;
try {
  keys = parseKeys(MCP_API_KEYS);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const app = createApp({
  crm: createCrm({ url: CRM_API_URL, email: CRM_EMAIL, password: CRM_PASSWORD }),
  leadOwnerEmail: LEAD_OWNER_EMAIL,
  keys,
  publicHost: PUBLIC_HOST,
});

// Localhost only: the outside world comes in through Caddy.
app.listen(Number(PORT), '127.0.0.1', (err) => {
  if (err) {
    console.error(`Could not start: ${err.message}`);
    process.exit(1);
  }
  console.log(`CRM MCP server on http://127.0.0.1:${PORT}/mcp`);
});
