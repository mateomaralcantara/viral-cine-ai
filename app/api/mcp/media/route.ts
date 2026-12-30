/** Descarga de recursos privados mediante URL firmada de acceso limitado (sin sesión ni token). */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { verifyMediaUrl } from '@/lib/mcp/signed-url';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const TYPES: Record<string, string> = { mp4: 'video/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', json: 'application/json' };

export async function GET(request: Request) {
  const ok = verifyMediaUrl(new URL(request.url).searchParams);
  if (!ok) return new Response('Enlace inválido o caducado.', { status: 403 });
  const info = await stat(ok.file).catch(() => null);
  if (!info?.isFile()) return new Response('No existe.', { status: 404 });
  const ext = ok.file.split('.').pop()!.toLowerCase();
  return new Response(Readable.toWeb(createReadStream(ok.file)) as ReadableStream, {
    headers: { 'Content-Type': TYPES[ext] ?? 'application/octet-stream', 'Content-Length': String(info.size), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
  });
}
