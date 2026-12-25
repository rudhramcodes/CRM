import { createHash, timingSafeEqual } from 'node:crypto';
import { requireBearerAuth } from '@modelcontextprotocol/express';
import { OAuthError, OAuthErrorCode } from '@modelcontextprotocol/server';

const MIN_KEY_LENGTH = 32;
const sha256 = (text) => createHash('sha256').update(text).digest();

// "palak:<key>,ashif:<key>" -> one named key per person. Errors never include a key.
export function parseKeys(value) {
  const people = value.split(',').map((entry, i) => {
    const [name, key, ...rest] = entry.trim().split(':');
    if (!/^[a-z0-9_-]+$/i.test(name) || !key || rest.length) {
      throw new Error('MCP_API_KEYS must look like palak:<key>,ashif:<key>');
    }
    // By position: with name and key swapped, naming the person would print the key.
    if (key.length < MIN_KEY_LENGTH) {
      throw new Error(`MCP_API_KEYS entry ${i + 1}: the key is shorter than ${MIN_KEY_LENGTH} characters`);
    }
    return { name, key };
  });
  for (const field of ['name', 'key']) {
    if (new Set(people.map((p) => p[field])).size < people.length) throw new Error(`MCP_API_KEYS repeats a ${field}`);
  }
  return people.map(({ name, key }) => ({ name, hash: sha256(key) }));
}

// The only place that decides who may call /mcp. OAuth 2.1 replaces verifyAccessToken and nothing else:
// the rest of the server only reads the caller's name from clientId.
export function createAuth(keys) {
  const verifyAccessToken = async (token) => {
    // Equal-length hashes in constant time, and every key checked, so timing says nothing about a guess.
    const hash = sha256(token);
    const [match] = keys.filter((k) => timingSafeEqual(k.hash, hash));
    if (!match) throw new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid API key');
    // The SDK refuses a token without an expiry; keys last until removed from .env.
    return { token, clientId: match.name, scopes: [], expiresAt: Math.floor(Date.now() / 1000) + 3600 };
  };
  return requireBearerAuth({ verifier: { verifyAccessToken } });
}
