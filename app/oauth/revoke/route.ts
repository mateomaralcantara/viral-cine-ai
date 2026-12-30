import { revokeToken } from '@/lib/mcp/auth/oauth';
import { jsonResponse, preflight } from '@/lib/mcp/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Revocación RFC 7009: siempre 200 (no revela si el token existía). */
export async function POST(request: Request) {
  const form = new URLSearchParams(await request.text().catch(() => ''));
  const token = form.get('token');
  if (token) await revokeToken(token).catch(() => undefined);
  return jsonResponse({}, 200);
}
export const OPTIONS = preflight;
