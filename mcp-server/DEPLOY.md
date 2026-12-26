# Deploying the CRM MCP server

This puts the MCP server at `https://mcp.rudhramgroup.com/mcp`, next to the CRM on the same VPS.

Claude reaches Caddy over HTTPS (port 443), Caddy passes it to the MCP server (port 3100), and that calls the CRM API
(port 3001). Caddy is the web server this VPS already uses, so there is no Nginx here: it would need the same ports.

- Run the commands **on the VPS as root**, one block at a time, unless a step says "on your Mac".
- After each block, compare the result with **Expect**. If it differs, stop there.
- The CRM's code, settings and process are not touched. The MCP server gets its own folder, `/opt/crm-mcp`,
  because the CRM's deploy resets `/root/crm` every time `main` changes.

## 1. Before you start

**In your domain's DNS settings**, add an `A` record: name `mcp`, value = the VPS's IP address.
On Cloudflare, set it to "DNS only" (grey cloud).

**In the CRM**, log in as an admin, open Users and choose **Create User** for the service account:

| Field | Value |
|---|---|
| Name | Claude Service |
| Email | a mailbox you control |
| Role | **HR** (the server refuses to work with an admin account) |
| Password | make one with the command below; use it nowhere else |

```bash
echo "Aa1$(openssl rand -hex 16)"
```

This account appears in staff lists, and attendance will mark it absent.

**On the VPS**, check what is already there:

```bash
node -v
curl -s http://127.0.0.1:3001/api/health; echo
ss -ltnp | grep -E ':(80|443|3100) '
getent ahostsv4 mcp.rudhramgroup.com
readlink -f "$(command -v node)" "$(command -v pm2)"
systemctl is-enabled pm2-root
ps -o args= -C caddy
```

**Expect**, in order:

1. `v20.12` or newer.
2. `"message":"CRM API is running"`. Anything else means the CRM is on another port.
3. `caddy` on ports 80 and 443, and nothing on 3100.
4. The VPS's IP address. DNS can take an hour.
5. Two paths. If either starts with `/root/`, read the note in step 4.
6. `enabled`. Anything else is fixed in step 5.
7. A line with `--config /etc/caddy/Caddyfile`. If the path is different, use yours in steps 6 and 10. If there is no
   such file at all, stop: step 6 doesn't fit.

## 2. Install

```bash
cd /root/crm
git worktree add --detach /opt/crm-mcp origin/main
cd /opt/crm-mcp/mcp-server
npm ci --omit=dev
```

**Expect** `found 0 vulnerabilities`. `/root/crm` stays on `main`.

Make a user with no login and no rights, so that a break-in here can't read the CRM's own `.env`:

```bash
useradd --system --user-group --no-create-home --shell /usr/sbin/nologin crm-mcp
```

## 3. Settings

Make one key per person, and keep each in a password manager:

```bash
openssl rand -hex 32
```

Create the file so that only root and the new user can read it, then fill it in:

```bash
cd /opt/crm-mcp/mcp-server
install -m 640 -o root -g crm-mcp .env.example .env
nano .env
```

```ini
PORT=3100
CRM_API_URL=http://127.0.0.1:3001
CRM_EMAIL=the service account's email
CRM_PASSWORD='the service account's password'
LEAD_OWNER_EMAIL=Palak's CRM email
MCP_API_KEYS=faizal:KEY1,palak:KEY2
PUBLIC_HOST=mcp.rudhramgroup.com
```

Keep the single quotes around the password: without them, everything after a `#` is lost.
Save with `Ctrl+O`, `Enter`, `Ctrl+X`.

## 4. Start it with PM2

```bash
cd /opt/crm-mcp/mcp-server
pm2 start src/index.js --name crm-mcp --uid crm-mcp --gid crm-mcp
```

> If step 1 showed a path under `/root/`, leave out `--uid crm-mcp --gid crm-mcp`: that user can't open Node there.
> The server then runs as root, as the CRM does. It works, but a break-in would reach more.

```bash
sleep 3
pm2 logs crm-mcp --lines 5 --nostream
curl -s http://127.0.0.1:3100/health; echo
ss -ltn | grep 3100
ps -o user= -p "$(pm2 pid crm-mcp)"
```

**Expect** `CRM MCP server on http://127.0.0.1:3100/mcp`, then `{"status":"ok"}`, then **`127.0.0.1:3100`**
(never `0.0.0.0` or `*`), then `crm-mcp`.

## 5. Restart on reboot

`pm2 save` records every app as it is now, so first check that they are all `online`:

```bash
pm2 list
```

```bash
pm2 save
```

Only if step 1 did not say `enabled`:

```bash
pm2 startup systemd
```

The VPS asks for a restart. Do it at a quiet time, because the CRM goes down with it for a minute or two. Then run
`pm2 list` again and **expect** every app `online`.

## 6. HTTPS with Caddy

The DNS record must work first: `getent ahostsv4 mcp.rudhramgroup.com` has to print the VPS's IP address. Caddy asks for
the certificate as soon as it knows the name, and too many failed tries get blocked for a while.

Keep a copy of the current settings, then add the new site at the end. The other sites are not changed:

```bash
cp -p /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-mcp
cat >> /etc/caddy/Caddyfile <<'EOF'

mcp.rudhramgroup.com {
	request_body {
		max_size 128KB
	}

	@mcp path /mcp /health
	handle @mcp {
		reverse_proxy 127.0.0.1:3100 {
			flush_interval -1
		}
	}

	handle {
		respond 404
	}
}
EOF
caddy validate --config /etc/caddy/Caddyfile
```

`flush_interval -1` is Caddy's way to turn response buffering off.

**Expect** `Valid configuration` at the end. **If not, don't reload.** Put the copy back, and nothing has changed:

```bash
cp -p /etc/caddy/Caddyfile.before-mcp /etc/caddy/Caddyfile
```

If it is valid, load it. This doesn't interrupt the other sites:

```bash
systemctl reload caddy
sleep 20
echo | openssl s_client -connect mcp.rudhramgroup.com:443 -servername mcp.rudhramgroup.com 2>/dev/null | openssl x509 -noout -issuer -enddate
```

**Expect** an issuer with `Let's Encrypt` and a date about three months ahead. Caddy renews it by itself, so there is no
Certbot to install. If nothing prints, wait a minute, then look at `journalctl -u caddy -n 30 --no-pager`.

Open the CRM in a browser too, to see that it still works.

## 7. Check that it works

```bash
cd /opt/crm-mcp/mcp-server
curl -s https://mcp.rudhramgroup.com/health; echo
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://mcp.rudhramgroup.com/mcp
KEY=$(sed -n 's/^MCP_API_KEYS=[^:]*:\([^,]*\).*/\1/p' .env)
curl -s https://mcp.rudhramgroup.com/mcp \
  -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_leads","arguments":{"limit":1}}}' \
  | grep -oE 'total[^,}]*|"text":"[A-Z][^"]*|error.*'
unset KEY
```

**Expect** `{"status":"ok"}`, then `401`, then `total` with your number of leads. The last one proves the key, the
service account and the CRM connection together, without showing a client.

| You see | Meaning |
|---|---|
| `502` | The MCP server isn't running: `pm2 logs crm-mcp --lines 30 --nostream` |
| `403` | `PUBLIC_HOST` is missing or misspelt in `.env` |
| `401` with a key | The key isn't in `MCP_API_KEYS`, or the server wasn't restarted |
| `couldn't log in to the CRM` | Wrong `CRM_EMAIL` or `CRM_PASSWORD` |
| `account isn't allowed` | The service account is an admin. Give it the HR role |

**On your Mac**, check that the Node port is closed to the internet (put in the VPS's IP address):

```bash
curl -m 5 http://YOUR_VPS_IP:3100/health
```

**Expect** a failure to connect.

## 8. Connect Claude

**Own account (Free, Pro, Max, Ultra).** Free allows one custom connector.

1. Open <https://claude.ai/customize/connectors>, then **Add** > **Add custom connector**.
2. URL: `https://mcp.rudhramgroup.com/mcp`. Name: `Rudhram CRM`.
3. For sign-in choose **API key**, paste your own key, and under **Send as** choose **Authorization: Bearer**.
   If there is no **API key** choice, choose **No sign-in**, open **Request headers**, pick `authorization`, and enter
   `Bearer ` (with the space) followed by your key.
   Don't leave it on **OAuth**: this server has no login page, so Claude then says "Couldn't reach" it. The sign-in
   can't be changed later, so remove the connector and add it again.
4. Click **Add**. On the connector's page, set `create_lead` and `update_lead_status` to ask for approval.
5. In a chat, turn the connector on with **+** > **Connectors**, and ask "Show me the newest leads".

**Team or Enterprise plan.** An Owner adds it once, in **Organization settings > Connectors**. Everyone in that
organization then shares that one key, so make a separate one, such as `team:KEY`. The log will say `team`, not who it
was, and everyone in that Claude organization can see client data.

**Claude Code.** Leave a space before the command to keep the key out of most shells' history:

```bash
 claude mcp add --transport http rudhram-crm https://mcp.rudhramgroup.com/mcp --header "Authorization: Bearer YOUR_KEY"
```

To change a key in Claude, remove the connector and add it again.

## 9. Everyday jobs

**Add or remove a person, or replace a leaked key:** edit `MCP_API_KEYS` in `.env`, then restart. A removed key stops
working at once.

```bash
nano /opt/crm-mcp/mcp-server/.env
pm2 restart crm-mcp
```

**See who changed what** (time, person, tool and record ID; no client details):

```bash
grep -h '"tool"' /root/.pm2/logs/crm-mcp-out.log | tail -20
```

**Update to a newer version**, after it is merged into `main`. Merging redeploys and restarts the CRM, as always, but the
MCP server changes only when you run this. Note the commit the first line prints, for a rollback:

```bash
cd /opt/crm-mcp && git rev-parse --short HEAD
git fetch origin main
git checkout --detach origin/main
cd mcp-server && npm ci --omit=dev && pm2 restart crm-mcp
```

## 10. Roll back

**Cut off all access now.** The CRM keeps running:

```bash
pm2 stop crm-mcp
```

Bring it back with `pm2 start crm-mcp`.

**Go back to an earlier version** (put in the commit you noted):

```bash
cd /opt/crm-mcp && git checkout --detach OLD_COMMIT
cd mcp-server && npm ci --omit=dev && pm2 restart crm-mcp
```

**Remove everything.** This deletes `/opt/crm-mcp` with its `.env`; no CRM data is in there:

```bash
pm2 delete crm-mcp && pm2 save
git -C /root/crm worktree remove --force /opt/crm-mcp
userdel crm-mcp
```

In `/etc/caddy/Caddyfile`, delete the whole `mcp.rudhramgroup.com { ... }` block, then:

```bash
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```

Then deactivate the service account in the CRM and delete the `mcp` DNS record.

## 11. Later: team logins and ChatGPT (OAuth 2.1)

Not built. Keys are enough while a few people use Claude. OAuth is needed when:

- **ChatGPT** should connect. It offers OAuth or no authentication, and has no field for an API key.
- **A Claude Team plan** is in use and the log must show each person, not one shared key.

The plan:

1. **Use a hosted identity provider** (such as Auth0, WorkOS or Stytch) instead of writing a login server. People sign
   in with their work account, and only invited `rudhramenterprises.com` accounts are let in.
2. **It must support** the authorization code flow with PKCE (`S256`), Client ID Metadata Documents or dynamic client
   registration, and the `resource` parameter copied into the token's audience.
3. **Allow these redirect addresses:**
   - Claude: `https://claude.ai/api/mcp/auth_callback`
   - Claude Code: `http://localhost/callback` and `http://127.0.0.1/callback`, on any port
   - ChatGPT: the exact address shown on its page for the server
4. **Change `src/auth.js`** to verify the provider's token (signature, issuer, audience, expiry) and put the person's
   email in `clientId`. The rate limit and the write log then work per person unchanged.
5. **Change `src/app.js`** to publish the protected-resource metadata with the SDK's `mcpAuthMetadataRouter`, so that
   Claude and ChatGPT find the login page.
6. **Move over gently:** accept both keys and logins for a week, then remove the keys.

This proves who is asking, but the CRM still sees one service account. Giving each person their own CRM permissions needs
a change in the CRM backend, so it is a separate decision.
