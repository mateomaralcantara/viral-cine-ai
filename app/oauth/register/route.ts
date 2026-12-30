import { OAuthError, registerClient } from '@/lib/mcp/auth/oauth';
import { auditLog } from '@/lib/mcp/audit';
import { jsonResponse, preflight } from '@/lib/mcp/http';
import { clientIp, rateLimit, RATE_RULES } from '@/lib/mcp/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Registro dinámico de clientes (RFC 7591). */
export async function POST(request: Request) {
  const rl = rateLimit('register:' + clientIp(request), RATE_RULES.oauth);
  if (!rl.allowed) return jsonResponse({ error: 'too_many_requests' }, 429, { 'Retry-After': String(rl.retryAfterS) });
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return jsonResponse({ error: 'invalid_client_metadata', error_description: 'JSON inválido.' }, 400); }
  try {
    const client = await registerClient(body);
    await auditLog({ actor: { clientId: client.client_id, via: 'oauth' }, action: 'oauth:register', outcome: 'ok', detail: { client_name: client.client_name, redirect_uris: client.redirect_uris } });
    return jsonResponse({ ...client, client_id_issued_at: Math.floor(Date.parse(client.created_at) / 1000) }, 201);
  } catch (error) {
    const e = error instanceof OAuthError ? error : new OAuthError('invalid_client_metadata', 'Registro rechazado.');
    return jsonResponse({ error: e.code, error_description: e.message }, e.status);
  }
}
export const OPTIONS = preflight;
