import { NextResponse } from 'next/server';
import { localAdminAuthorized } from '@/lib/v7/security/local-studio-session';
import { controlAction, controlSnapshot } from '@/lib/mcp/control';
import { publicError } from '@/lib/mcp/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const noStore = { 'Cache-Control': 'private, no-store' };
const denied = () => NextResponse.json({ ok: false, error: 'El MCP Control Center solo funciona en el estudio local con la sesión de administrador (V7_CINEMA_ADMIN_TOKEN).' }, { status: 403, headers: noStore });

export async function GET(request: Request) {
  if (!localAdminAuthorized(request)) return denied();
  return NextResponse.json({ ok: true, ...(await controlSnapshot(request)) }, { headers: noStore });
}

export async function POST(request: Request) {
  if (!localAdminAuthorized(request)) return denied();
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return NextResponse.json({ ok: false, error: 'JSON inválido.' }, { status: 400, headers: noStore }); }
  try {
    return NextResponse.json({ ok: true, result: await controlAction(request, body) }, { headers: noStore });
  } catch (error) {
    const e = publicError(error);
    return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.code === 'internal' ? 400 : 409, headers: noStore });
  }
}
