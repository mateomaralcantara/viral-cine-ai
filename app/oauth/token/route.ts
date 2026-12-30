import { exchangeCode, OAuthError, refreshTokens } from '@/lib/mcp/auth/oauth';
import { auditLog } from '@/lib/mcp/audit';
import { jsonResponse, preflight } from '@/lib/mcp/http';
import { clientIp, rateLimit, RATE_RULES } from '@/lib/mcp/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function readForm(request: Request) {
  const type = request.headers.get('content-type') ?? '';
  if (type.includes('application/json')) return new URLSearchParams(Object.entries(await request.json() as Record<string, string>));
  return new URLSearchParams(await request.text());
}

export async function POST(request: Request) {
  const rl = rateLimit('token:' + clientIp(request), RATE_RULES.oauth);
  if (!rl.allowed) return jsonResponse({ error: 'too_many_requests' }, 429, { 'Retry-After': String(rl.retryAfterS) });
  let form: URLSearchParams;
  try { form = await readForm(request); } catch { return jsonResponse({ error: 'invalid_request' }, 400); }
  const grant = form.get('grant_type');
  const clientId = form.get('client_id') ?? '';
  try {
    if (grant === 'authorization_code') {
      const out = await exchangeCode({ code: form.get('code') ?? '', clientId, redirectUri: form.get('redirect_uri') ?? '', codeVerifier: form.get('code_verifier') ?? '', resource: form.get('resource') ?? undefined });
      await auditLog({ actor: { clientId, via: 'oauth' }, action: 'oauth:token', outcome: 'ok', detail: { grant, scope: out.scope } });
      return jsonResponse(out, 200, { Pragma: 'no-cache' });
    }
    if (grant === 'refresh_token') {
      const out = await refreshTokens({ refreshToken: form.get('refresh_token') ?? '', clientId, scope: form.get('scope') ?? undefined });
      return jsonResponse(out, 200, { Pragma: 'no-cache' });
    }
    return jsonResponse({ error: 'unsupported_grant_type' }, 400);
  } catch (error) {
    const e = error instanceof OAuthError ? error : new OAuthError('invalid_request', 'Solicitud rechazada.');
    await auditLog({ actor: { clientId, via: 'oauth' }, action: 'oauth:token', outcome: 'denied', detail: { grant, error: e.message } });
    return jsonResponse({ error: e.code, error_description: e.message }, e.status);
  }
}
export const OPTIONS = preflight;
