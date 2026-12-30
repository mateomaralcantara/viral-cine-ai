/**
 * Pantalla de consentimiento OAuth del MCP Gateway. La persona inicia sesión con su usuario de ViralCine
 * y decide qué permisos concede a ChatGPT / Claude. Sin contraseña no hay código (CSRF inútil).
 */
import { getClient, issueCode } from '@/lib/mcp/auth/oauth';
import { auditLog } from '@/lib/mcp/audit';
import { mcpResourceUrl, publicBaseUrl } from '@/lib/mcp/config';
import { escapeHtml } from '@/lib/mcp/http';
import { authenticateUser, MCP_SCOPES, parseScopes, ROLE_SCOPES, type McpScope } from '@/lib/mcp/permissions';
import { clientIp, rateLimit, RATE_RULES } from '@/lib/mcp/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SECURITY_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'"
};

type Params = { client_id: string; redirect_uri: string; code_challenge: string; code_challenge_method: string; state: string; scope: string; resource: string; response_type: string };
const FIELDS: Array<keyof Params> = ['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource', 'response_type'];

function page(title: string, body: string, status = 200) {
  return new Response(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:Inter,system-ui,sans-serif;color:#f8fafc;background:radial-gradient(circle at 6% 0%,rgba(109,40,217,.28),transparent 27rem),radial-gradient(circle at 95% 20%,rgba(14,165,233,.15),transparent 30rem),#050710}
.card{width:min(460px,92vw);border:1px solid rgba(148,163,184,.16);border-radius:24px;padding:28px;background:linear-gradient(145deg,rgba(18,22,38,.95),rgba(9,12,24,.88));box-shadow:0 22px 70px rgba(0,0,0,.35)}
.eyebrow{font-size:11px;font-weight:900;letter-spacing:.24em;text-transform:uppercase;color:#c4b5fd}
h1{margin:.4rem 0 1rem;font-size:24px}p{color:#94a3b8;line-height:1.5}
label{display:block;margin:.8rem 0 .3rem;font-size:13px;color:#cbd5e1;font-weight:700}
input[type=text],input[type=password]{width:100%;box-sizing:border-box;border:1px solid rgba(148,163,184,.25);border-radius:14px;background:rgba(3,6,18,.75);padding:.75rem .9rem;color:#f8fafc}
.scope{display:flex;gap:.6rem;align-items:flex-start;margin:.5rem 0;padding:.6rem .7rem;border-radius:12px;background:rgba(124,58,237,.08);border:1px solid rgba(124,58,237,.18);font-size:13px;color:#e2e8f0}
.scope b{display:block}.warn{color:#fbbf24}
.row{display:flex;gap:.6rem;margin-top:1.2rem}
button{flex:1;border:0;border-radius:14px;padding:.8rem 1rem;font-weight:800;cursor:pointer;color:#fff;background:linear-gradient(120deg,#7c3aed,#2563eb)}
button.secondary{background:rgba(148,163,184,.14)}
.err{color:#fca5a5;font-weight:700}
</style></head><body><main class="card"><div class="eyebrow">ViralCine · MCP Gateway</div>${body}</main></body></html>`, { status, headers: SECURITY_HEADERS });
}

async function validate(p: Params, request: Request) {
  if (p.response_type !== 'code') return 'response_type debe ser code.';
  const client = await getClient(p.client_id);
  if (!client) return 'Cliente desconocido o revocado.';
  if (!client.redirect_uris.includes(p.redirect_uri)) return 'redirect_uri no registrada para este cliente.';
  if (p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) return 'PKCE S256 obligatorio.';
  if (p.resource && p.resource !== mcpResourceUrl(request)) return 'El recurso pedido no es este servidor MCP.';
  return null;
}

function readParams(src: URLSearchParams): Params {
  return Object.fromEntries(FIELDS.map((f) => [f, (src.get(f) ?? '').slice(0, 2048)])) as Params;
}

function form(p: Params, clientName: string, error = '') {
  const asked = parseScopes(p.scope);
  const scopes = (asked.length ? asked : ['viralcine.read']) as McpScope[];
  const hidden = FIELDS.map((f) => `<input type="hidden" name="${f}" value="${escapeHtml(p[f])}">`).join('');
  const boxes = scopes.map((s) => `<label class="scope"><input type="checkbox" name="grant" value="${s}" ${s === 'viralcine.generate' ? '' : 'checked'}><span><b>${s}</b>${escapeHtml(MCP_SCOPES[s])}${s === 'viralcine.generate' ? '<br><span class="warn">Aun así, cada gasto necesita tu aprobación en el Control Center.</span>' : ''}</span></label>`).join('');
  return page('Autorizar ' + clientName, `<h1>${escapeHtml(clientName)} quiere acceder a tu estudio</h1>
<p>Podrá trabajar con las películas de tu organización según tu rol. Nunca verá claves de proveedores ni podrá aprobar gastos.</p>
${error ? `<p class="err">${escapeHtml(error)}</p>` : ''}
<form method="post" autocomplete="off">${hidden}
<label for="u">Usuario de ViralCine</label><input id="u" type="text" name="username" required maxlength="40">
<label for="p">Contraseña</label><input id="p" type="password" name="password" required maxlength="200">
<div style="margin-top:1rem">${boxes}</div>
<div class="row"><button type="submit" name="decision" value="deny" class="secondary" formnovalidate>Denegar</button><button type="submit" name="decision" value="allow">Autorizar</button></div>
</form>`);
}

function redirectTo(uri: string, params: Record<string, string>) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return new Response(null, { status: 302, headers: { Location: u.toString(), 'Cache-Control': 'no-store' } });
}

export async function GET(request: Request) {
  const p = readParams(new URL(request.url).searchParams);
  const problem = await validate(p, request);
  if (problem) return page('Solicitud inválida', `<h1>Solicitud inválida</h1><p class="err">${escapeHtml(problem)}</p>`, 400);
  const client = await getClient(p.client_id);
  return form(p, client!.client_name);
}

export async function POST(request: Request) {
  const body = new URLSearchParams(await request.text());
  const p = readParams(body);
  const problem = await validate(p, request);
  if (problem) return page('Solicitud inválida', `<h1>Solicitud inválida</h1><p class="err">${escapeHtml(problem)}</p>`, 400);
  const client = (await getClient(p.client_id))!;
  const iss = publicBaseUrl(request);
  if (body.get('decision') !== 'allow') {
    await auditLog({ actor: { clientId: p.client_id, via: 'oauth' }, action: 'oauth:consent', outcome: 'denied', detail: { reason: 'usuario denegó' } });
    return redirectTo(p.redirect_uri, { error: 'access_denied', state: p.state, iss });
  }
  const username = (body.get('username') ?? '').slice(0, 40);
  const rl = rateLimit('login:' + clientIp(request) + ':' + username.toLowerCase(), RATE_RULES.login);
  if (!rl.allowed) return form(p, client.client_name, `Demasiados intentos. Espera ${Math.ceil(rl.retryAfterS / 60)} min.`);
  const user = await authenticateUser(username, (body.get('password') ?? '').slice(0, 200));
  if (!user) {
    await auditLog({ actor: { clientId: p.client_id, via: 'oauth' }, action: 'oauth:consent', outcome: 'denied', detail: { username, reason: 'credenciales' } });
    return form(p, client.client_name, 'Usuario o contraseña incorrectos.');
  }
  const asked = parseScopes(p.scope);
  const requested = asked.length ? asked : ['viralcine.read' as McpScope];
  const checked = new Set(body.getAll('grant'));
  const granted = requested.filter((s) => checked.has(s) && ROLE_SCOPES[user.role].includes(s));
  if (!granted.length) return form(p, client.client_name, 'Tu rol no permite ninguno de los permisos marcados.');
  const code = await issueCode({ clientId: p.client_id, userId: user.id, orgId: user.orgId, scopes: granted, films: null, redirectUri: p.redirect_uri, codeChallenge: p.code_challenge, resource: p.resource || mcpResourceUrl(request) });
  await auditLog({ actor: { userId: user.id, orgId: user.orgId, clientId: p.client_id, via: 'oauth' }, action: 'oauth:consent', outcome: 'ok', detail: { client: client.client_name, scopes: granted } });
  return redirectTo(p.redirect_uri, { code, state: p.state, iss });
}
