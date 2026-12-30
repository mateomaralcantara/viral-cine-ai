/**
 * Servidor de autorización OAuth 2.1 del MCP Gateway (requisitos MCP 2025-06-18 / 2025-11-25):
 *  - Metadatos RFC 8414 y Protected Resource Metadata RFC 9728.
 *  - Registro dinámico de clientes RFC 7591 (Claude y ChatGPT lo usan).
 *  - Código de autorización + PKCE S256 obligatorio, indicador de recurso RFC 8707 (audiencia /mcp).
 *  - Tokens opacos: solo se guarda su SHA-256; refresh token rotatorio con detección de reutilización.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { ACCESS_TOKEN_TTL_S, AUTH_CODE_TTL_S, REFRESH_TOKEN_TTL_S } from '../config';
import { mcpPath, readJson, updateJson } from '../store';
import { ALL_SCOPES, type McpScope } from '../permissions';

export type OAuthClient = {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  token_endpoint_auth_method: 'none';
  grant_types: string[];
  response_types: string[];
  created_at: string;
  revoked_at?: string;
};
type AuthCode = { codeHash: string; clientId: string; userId: string; orgId: string; scopes: McpScope[]; films: string[] | null; redirectUri: string; codeChallenge: string; resource: string; expiresAt: number; used?: boolean };
export type TokenRecord = {
  id: string; hash: string; kind: 'access' | 'refresh'; familyId: string;
  clientId: string; userId: string; orgId: string; scopes: McpScope[]; films: string[] | null; resource: string;
  createdAt: string; expiresAt: number; revokedAt?: string; lastUsedAt?: string; rotatedTo?: string;
};

const clientsFile = () => mcpPath('oauth-clients.json');
const codesFile = () => mcpPath('oauth-codes.json');
const tokensFile = () => mcpPath('oauth-tokens.json');
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const now = () => Math.floor(Date.now() / 1000);

export class OAuthError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}

export function validRedirectUri(uri: string) {
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
}

export async function registerClient(body: Record<string, unknown>): Promise<OAuthClient> {
  const redirects = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!redirects.length || redirects.length > 10 || !redirects.every(validRedirectUri)) {
    throw new OAuthError('invalid_redirect_uri', 'redirect_uris debe contener URIs HTTPS (o http://localhost).');
  }
  const method = String(body.token_endpoint_auth_method ?? 'none');
  if (method !== 'none') throw new OAuthError('invalid_client_metadata', 'Solo clientes públicos con PKCE (token_endpoint_auth_method=none).');
  const grants = Array.isArray(body.grant_types) ? body.grant_types.map(String) : ['authorization_code', 'refresh_token'];
  if (grants.some((g) => g !== 'authorization_code' && g !== 'refresh_token')) throw new OAuthError('invalid_client_metadata', 'grant_types no soportado.');
  const name = String(body.client_name ?? 'Cliente MCP').replace(/[\u0000-\u001f<>]/g, '').slice(0, 100) || 'Cliente MCP';
  const client: OAuthClient = {
    client_id: 'vcc_' + randomBytes(16).toString('hex'), client_name: name, redirect_uris: redirects,
    token_endpoint_auth_method: 'none', grant_types: grants, response_types: ['code'], created_at: new Date().toISOString()
  };
  await updateJson<OAuthClient[], void>(clientsFile(), [], (all) => {
    if (all.length >= 500) throw new OAuthError('invalid_client_metadata', 'Demasiados clientes registrados.', 429);
    return { next: [...all, client], result: undefined };
  });
  return client;
}

export async function listClients() { return readJson<OAuthClient[]>(clientsFile(), []); }
export async function getClient(clientId: string) {
  const c = (await listClients()).find((x) => x.client_id === clientId);
  return c && !c.revoked_at ? c : null;
}

export async function issueCode(input: Omit<AuthCode, 'codeHash' | 'expiresAt'>) {
  const code = 'vcac_' + randomBytes(32).toString('base64url');
  await updateJson<AuthCode[], void>(codesFile(), [], (all) => ({
    next: [...all.filter((c) => c.expiresAt > now() && !c.used), { ...input, codeHash: sha(code), expiresAt: now() + AUTH_CODE_TTL_S }],
    result: undefined
  }));
  return code;
}

function pkceOk(verifier: string, challenge: string) {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const a = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function mintPair(base: Omit<TokenRecord, 'id' | 'hash' | 'kind' | 'createdAt' | 'expiresAt'>) {
  const access = 'vca_' + randomBytes(32).toString('base64url');
  const refresh = 'vcr_' + randomBytes(32).toString('base64url');
  const created = new Date().toISOString();
  const accessRec: TokenRecord = { ...base, id: randomUUID(), hash: sha(access), kind: 'access', createdAt: created, expiresAt: now() + ACCESS_TOKEN_TTL_S };
  const refreshRec: TokenRecord = { ...base, id: randomUUID(), hash: sha(refresh), kind: 'refresh', createdAt: created, expiresAt: now() + REFRESH_TOKEN_TTL_S };
  return { access, refresh, records: [accessRec, refreshRec] };
}

function tokenResponse(access: string, refresh: string, scopes: McpScope[]) {
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TOKEN_TTL_S, refresh_token: refresh, scope: scopes.join(' ') };
}

export async function exchangeCode(p: { code: string; clientId: string; redirectUri: string; codeVerifier: string; resource?: string }) {
  const client = await getClient(p.clientId);
  if (!client) throw new OAuthError('invalid_client', 'Cliente desconocido o revocado.', 401);
  const found = await updateJson<AuthCode[], AuthCode | null>(codesFile(), [], (all) => {
    const c = all.find((x) => x.codeHash === sha(p.code));
    if (!c) return { next: all, result: null };
    const wasUsed = c.used === true;
    c.used = true; // un código sirve una sola vez, incluso si la verificación falla
    return { next: all, result: wasUsed ? null : c };
  });
  if (!found || found.expiresAt < now()) throw new OAuthError('invalid_grant', 'Código inválido, usado o caducado.');
  if (found.clientId !== p.clientId || found.redirectUri !== p.redirectUri) throw new OAuthError('invalid_grant', 'El código no corresponde a este cliente o redirect_uri.');
  if (!pkceOk(p.codeVerifier, found.codeChallenge)) throw new OAuthError('invalid_grant', 'PKCE inválido.');
  if (p.resource && p.resource !== found.resource) throw new OAuthError('invalid_target', 'El recurso no coincide.');
  const pair = await mintPair({ familyId: randomUUID(), clientId: found.clientId, userId: found.userId, orgId: found.orgId, scopes: found.scopes, films: found.films, resource: found.resource });
  await updateJson<TokenRecord[], void>(tokensFile(), [], (all) => ({ next: [...prune(all), ...pair.records], result: undefined }));
  return tokenResponse(pair.access, pair.refresh, found.scopes);
}

function prune(all: TokenRecord[]) {
  // Conserva revocados 7 días para auditoría; elimina caducados.
  return all.filter((t) => t.expiresAt > now() - 7 * 86400);
}

export async function refreshTokens(p: { refreshToken: string; clientId: string; scope?: string }) {
  const result = await updateJson<TokenRecord[], { access: string; refresh: string; scopes: McpScope[] } | 'reuse' | null>(tokensFile(), [], async (all) => {
    const rec = all.find((t) => t.hash === sha(p.refreshToken) && t.kind === 'refresh');
    if (!rec || rec.clientId !== p.clientId || rec.expiresAt < now()) return { next: all, result: null };
    if (rec.revokedAt || rec.rotatedTo) {
      // Reutilización de un refresh ya rotado: posible robo. Se revoca toda la familia.
      for (const t of all) if (t.familyId === rec.familyId && !t.revokedAt) t.revokedAt = new Date().toISOString();
      return { next: all, result: 'reuse' };
    }
    const asked = p.scope ? p.scope.split(/\s+/).filter(Boolean) as McpScope[] : rec.scopes;
    if (asked.some((s) => !rec.scopes.includes(s))) return { next: all, result: null };
    const pair = await mintPair({ familyId: rec.familyId, clientId: rec.clientId, userId: rec.userId, orgId: rec.orgId, scopes: asked, films: rec.films, resource: rec.resource });
    rec.rotatedTo = pair.records[1].id;
    return { next: [...prune(all), ...pair.records], result: { access: pair.access, refresh: pair.refresh, scopes: asked } };
  });
  if (result === 'reuse') throw new OAuthError('invalid_grant', 'Refresh token reutilizado: la conexión fue revocada por seguridad.');
  if (!result) throw new OAuthError('invalid_grant', 'Refresh token inválido o caducado.');
  return tokenResponse(result.access, result.refresh, result.scopes);
}

/** Valida un access token (opaco). Devuelve el registro o null. */
export async function verifyAccessToken(token: string, expectedResource: string): Promise<TokenRecord | null> {
  if (!/^vca_[A-Za-z0-9_-]{30,80}$/.test(token)) return null;
  const all = await readJson<TokenRecord[]>(tokensFile(), []);
  const rec = all.find((t) => t.hash === sha(token) && t.kind === 'access');
  if (!rec || rec.revokedAt || rec.expiresAt < now()) return null;
  if (rec.resource !== expectedResource) return null; // audiencia: el token solo vale para este /mcp
  if (!rec.scopes.every((s) => ALL_SCOPES.includes(s))) return null;
  const client = await getClient(rec.clientId);
  if (!client) return null;
  return rec;
}

export async function touchToken(id: string) {
  await updateJson<TokenRecord[], void>(tokensFile(), [], (all) => {
    const t = all.find((x) => x.id === id);
    if (t) t.lastUsedAt = new Date().toISOString();
    return { next: all, result: undefined };
  });
}

export async function listTokens() { return readJson<TokenRecord[]>(tokensFile(), []); }

export async function revokeToken(token: string) {
  await updateJson<TokenRecord[], void>(tokensFile(), [], (all) => {
    const rec = all.find((t) => t.hash === sha(token));
    if (rec) for (const t of all) if (t.familyId === rec.familyId && !t.revokedAt) t.revokedAt = new Date().toISOString();
    return { next: all, result: undefined };
  });
}

/** Revocación desde el Control Center: por conexión (familia), por cliente o por usuario. */
export async function revokeConnections(filter: { familyId?: string; clientId?: string; userId?: string }) {
  if (!filter.familyId && !filter.clientId && !filter.userId) throw new Error('Indica qué conexión revocar.');
  let count = 0;
  await updateJson<TokenRecord[], void>(tokensFile(), [], (all) => {
    for (const t of all) {
      if (t.revokedAt) continue;
      if ((filter.familyId && t.familyId === filter.familyId) || (filter.clientId && t.clientId === filter.clientId) || (filter.userId && t.userId === filter.userId)) {
        t.revokedAt = new Date().toISOString(); count++;
      }
    }
    return { next: all, result: undefined };
  });
  if (filter.clientId) {
    await updateJson<OAuthClient[], void>(clientsFile(), [], (all) => {
      for (const c of all) if (c.client_id === filter.clientId && !c.revoked_at) c.revoked_at = new Date().toISOString();
      return { next: all, result: undefined };
    });
  }
  return count;
}

export function authorizationServerMetadata(base: string) {
  return {
    issuer: base,
    authorization_endpoint: base + '/oauth/authorize',
    token_endpoint: base + '/oauth/token',
    registration_endpoint: base + '/oauth/register',
    revocation_endpoint: base + '/oauth/revoke',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ALL_SCOPES,
    service_documentation: base + '/v7/mcp'
  };
}

export function protectedResourceMetadata(base: string) {
  return {
    resource: base + '/mcp',
    authorization_servers: [base],
    scopes_supported: ALL_SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'ViralCine MCP Gateway',
    resource_documentation: base + '/v7/mcp'
  };
}

/**
 * Token personal (Control Center): para clientes MCP sin OAuth (CLI, MCP Inspector con cabecera).
 * Mismo almacén, mismos scopes y misma revocación que los tokens OAuth. Sin refresh: caduca en `days`.
 */
export async function mintPersonalToken(input: { userId: string; orgId: string; scopes: McpScope[]; films: string[] | null; resource: string; label: string; days: number }) {
  const clientId = 'vcc_personal_' + input.userId.slice(-12);
  await updateJson<OAuthClient[], void>(clientsFile(), [], (all) => {
    if (!all.some((c) => c.client_id === clientId && !c.revoked_at)) {
      all.push({ client_id: clientId, client_name: 'Token personal · ' + input.label.slice(0, 60), redirect_uris: [], token_endpoint_auth_method: 'none', grant_types: [], response_types: [], created_at: new Date().toISOString() });
    }
    return { next: all, result: undefined };
  });
  const token = 'vca_' + randomBytes(32).toString('base64url');
  const rec: TokenRecord = { id: randomUUID(), hash: sha(token), kind: 'access', familyId: randomUUID(), clientId, userId: input.userId, orgId: input.orgId, scopes: input.scopes, films: input.films, resource: input.resource, createdAt: new Date().toISOString(), expiresAt: now() + Math.max(1, Math.min(90, input.days)) * 86400 };
  await updateJson<TokenRecord[], void>(tokensFile(), [], (all) => ({ next: [...prune(all), rec], result: undefined }));
  return { token, expiresAt: new Date(rec.expiresAt * 1000).toISOString(), familyId: rec.familyId };
}
