/**
 * URLs firmadas (HMAC-SHA256) de acceso limitado para recursos privados (videos, fotos, montajes).
 * Caducan (por defecto 10 min, máx. 1 h), están ligadas a una ruta relativa dentro de la carpeta de la
 * película y no revelan el disco del estudio. La clave sale de VIRALCINE_MCP_SIGNING_SECRET.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { v7FilmRoot } from '@/lib/v7/storage/film-store';

function key() {
  const k = process.env.VIRALCINE_MCP_SIGNING_SECRET?.trim() ?? '';
  if (k.length < 32) return null;
  return k;
}
export const signingConfigured = () => key() !== null;

const ALLOWED_EXT = /\.(mp4|mp3|wav|m4a|jpg|jpeg|png|webp|json)$/i;

export function assertMediaPath(rel: string) {
  const norm = path.posix.normalize(rel.replace(/\\/g, '/'));
  if (norm.startsWith('..') || norm.startsWith('/') || norm.includes('\0') || !ALLOWED_EXT.test(norm)) throw new Error('Ruta de recurso no permitida.');
  if (/(^|\/)(\.env|oauth|mcp)(\/|$)/i.test(norm)) throw new Error('Ruta de recurso no permitida.');
  return norm;
}

function sign(filmId: string, rel: string, exp: number, k: string) {
  return createHmac('sha256', k).update(`v1|${filmId}|${rel}|${exp}`).digest('base64url');
}

export function signMediaUrl(base: string, filmId: string, relPath: string, ttlS = 600, at = Math.floor(Date.now() / 1000)) {
  const k = key();
  if (!k) return null;
  const rel = assertMediaPath(relPath);
  const exp = at + Math.max(30, Math.min(3600, ttlS));
  const u = new URL(base + '/api/mcp/media');
  u.searchParams.set('film', filmId);
  u.searchParams.set('path', rel);
  u.searchParams.set('exp', String(exp));
  u.searchParams.set('sig', sign(filmId, rel, exp, k));
  return { url: u.toString(), expiresAt: new Date(exp * 1000).toISOString() };
}

export function verifyMediaUrl(params: URLSearchParams, at = Math.floor(Date.now() / 1000)) {
  const k = key();
  if (!k) return null;
  const filmId = params.get('film') ?? '';
  const rel = params.get('path') ?? '';
  const exp = Number(params.get('exp'));
  const sig = params.get('sig') ?? '';
  if (!Number.isInteger(exp) || exp < at || exp > at + 3700) return null;
  let norm: string;
  try { norm = assertMediaPath(rel); v7FilmRoot(filmId); } catch { return null; }
  const a = Buffer.from(sig), b = Buffer.from(sign(filmId, norm, exp, k));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { filmId, file: path.join(v7FilmRoot(filmId), norm) };
}
