import { open, stat } from 'node:fs/promises';
import { localOriginAllowed } from '@/lib/v7/security/local-studio-session';
import { adFinishFile } from '@/lib/v7/ads/ad-finisher';
import { createFileByteRangeStream, parseVideoByteRange } from '@/lib/v7/media/file-byte-range-stream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TYPES: Record<string, string> = { '.mp4': 'video/mp4', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

/** Archivos del último acabado de un anuncio (ver en el navegador o descargar con ?descargar=1). */
export async function GET(request: Request) {
  if (!localOriginAllowed(request)) return new Response(null, { status: 403 });
  const params = new URL(request.url).searchParams;
  const filmId = params.get('filmId') ?? '';
  const name = params.get('nombre') ?? '';
  if (!/^film-[a-z0-9-]{2,120}$/.test(filmId)) return new Response(null, { status: 400 });
  const file = await adFinishFile(filmId, name).catch(() => null);
  if (!file) return new Response(null, { status: 404 });
  const meta = await stat(file);
  const type = TYPES[name.slice(name.lastIndexOf('.'))] ?? 'application/octet-stream';
  const headers: Record<string, string> = {
    'Content-Type': type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes',
    'Content-Disposition': `${params.get('descargar') === '1' ? 'attachment' : 'inline'}; filename="${filmId}-${name}"`
  };
  const requested = request.headers.get('range');
  const range = requested === null ? null : parseVideoByteRange(requested, meta.size);
  if (requested !== null && !range) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': 'bytes */' + meta.size } });
  const start = range?.start ?? 0, end = range?.end ?? meta.size - 1;
  headers['Content-Length'] = String(end - start + 1);
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${meta.size}`;
  const handle = await open(file, 'r');
  return new Response(createFileByteRangeStream(handle, start, end), { status: range ? 206 : 200, headers });
}
