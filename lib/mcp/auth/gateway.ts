/**
 * Authentication Gateway del endpoint /mcp: valida el Bearer (opaco, con audiencia), resuelve usuario,
 * organización y rol, y recorta los scopes del token a los que su rol permite HOY.
 * Respuestas 401 con WWW-Authenticate + resource_metadata (RFC 9728), como piden ChatGPT y Claude.
 */
import { mcpResourceUrl, protectedResourceMetadataUrl, publicBaseUrl } from '../config';
import type { McpContext } from '../context';
import { getSettings, getUser, ROLE_SCOPES } from '../permissions';
import { clientIp, rateLimit, RATE_RULES } from '../rate-limit';
import { getClient, touchToken, verifyAccessToken } from './oauth';

export type AuthResult = { ok: true; ctx: McpContext } | { ok: false; response: Response };

function challenge(request: Request, status: number, error?: string, description?: string) {
  const parts = [`resource_metadata="${protectedResourceMetadataUrl(request)}"`, 'scope="viralcine.read"'];
  if (error) parts.unshift(`error="${error}"`);
  if (description) parts.push(`error_description="${description.replace(/"/g, "'")}"`);
  return new Response(JSON.stringify({ error: error ?? 'unauthorized', error_description: description ?? 'Autenticación requerida.' }), {
    status, headers: { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer ' + parts.join(', '), 'Cache-Control': 'no-store' }
  });
}

export async function authenticateMcpRequest(request: Request): Promise<AuthResult> {
  const settings = await getSettings();
  if (!settings.enabled) return { ok: false, response: new Response(JSON.stringify({ error: 'MCP desactivado desde el Control Center.' }), { status: 503, headers: { 'Content-Type': 'application/json' } }) };
  const ip = clientIp(request);
  const header = request.headers.get('authorization') ?? '';
  const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  if (!token) {
    const rl = rateLimit('anon:' + ip, RATE_RULES.oauth);
    if (!rl.allowed) return { ok: false, response: new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': String(rl.retryAfterS) } }) };
    return { ok: false, response: challenge(request, 401) };
  }
  const rec = await verifyAccessToken(token, mcpResourceUrl(request));
  if (!rec) {
    rateLimit('badtoken:' + ip, RATE_RULES.oauth);
    return { ok: false, response: challenge(request, 401, 'invalid_token', 'Token inválido, caducado, revocado o para otro recurso.') };
  }
  const user = await getUser(rec.userId);
  if (!user || user.disabled || user.orgId !== rec.orgId) return { ok: false, response: challenge(request, 401, 'invalid_token', 'Usuario desactivado.') };
  const allowed = ROLE_SCOPES[user.role];
  const scopes = rec.scopes.filter((s) => allowed.includes(s));
  const client = await getClient(rec.clientId);
  void touchToken(rec.id).catch(() => undefined);
  return { ok: true, ctx: { via: 'mcp', userId: user.id, orgId: user.orgId, role: user.role, clientId: rec.clientId, clientName: client?.client_name, scopes, films: rec.films, tokenId: rec.id, baseUrl: publicBaseUrl(request) } };
}
