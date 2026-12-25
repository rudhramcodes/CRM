const TIMEOUT_MS = 15_000;

// A failure whose message is safe to show to the person using the tool.
export class CrmError extends Error {}

// Talks to the CRM's own API as the service account, so its validation and permissions always apply.
export function createCrm({ url, email, password }) {
  let session = null; // a promise, so calls that arrive together share one login

  const send = async (method, path, { query = {}, body, token } = {}) => {
    const target = new URL(`/api${path}`, url);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) target.searchParams.set(key, value);
    }
    try {
      const res = await fetch(target, {
        method,
        headers: {
          ...(body && { 'Content-Type': 'application/json' }),
          ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return { status: res.status, json: await res.json() };
    } catch (err) {
      console.error(`CRM request failed: ${method} (${err.name})`);
      throw new CrmError(
        method === 'PATCH' || (method === 'POST' && token)
          ? "The CRM didn't answer, so this may or may not have been saved. Check in the CRM before trying again."
          : "The CRM didn't answer. Try again in a minute.",
      );
    }
  };

  const login = async () => {
    const { status, json } = await send('POST', '/auth/login', { body: { email, password } });
    if (status !== 200 || !json.data?.accessToken) {
      console.error(`CRM login failed (${status})`);
      throw new CrmError("This server couldn't log in to the CRM. Ask an admin to check its service account.");
    }
    if (['super_admin', 'admin'].includes(json.data.user.role)) {
      console.error('CRM_EMAIL is an admin account. Use a separate service account with the HR role.');
      throw new CrmError("This server's CRM account isn't allowed here. Ask an admin to check its service account.");
    }
    return json.data.accessToken;
  };

  const getSession = () => {
    if (!session) {
      const attempt = login();
      session = attempt;
      // A failed login isn't kept, so the next call tries again.
      attempt.catch(() => {
        if (session === attempt) session = null;
      });
    }
    return session;
  };

  return async function request(method, path, options) {
    const current = getSession();
    let { status, json } = await send(method, path, { ...options, token: await current });

    // The token ran out. The CRM refused before doing anything, so repeating a write is safe.
    if (status === 401) {
      if (session === current) session = null;
      ({ status, json } = await send(method, path, { ...options, token: await getSession() }));
    }

    if (status >= 500 || status === 401) {
      console.error(`CRM answered ${status} to ${method}`);
      throw new CrmError('The CRM had a problem with this request. Try again later.');
    }
    if (status >= 400) {
      // Written for the CRM's own users, so safe to pass on. Never the stack a development CRM adds.
      const fields = (json.errors || [])
        .filter((e) => e.message !== json.message)
        .map((e) => `${e.field}: ${e.message}`);
      throw new CrmError([json.message, ...fields].join(' - '));
    }
    return json;
  };
}
