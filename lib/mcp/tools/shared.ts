/** Utilidades de lectura sobre el estudio V7 (gratis, solo disco). */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { FilmV7 } from '@/lib/v7/domain/film';
import { indexedScenes } from '@/lib/v7/production/scene-approval-board';
import { v7FilmRoot } from '@/lib/v7/storage/film-store';
import { isLocked, isRemoved } from '@/lib/v7/production/shot-lock';
import { invalid, notFound } from '../errors';

export function sceneOf(film: FilmV7, label: string) {
  const sc = indexedScenes(film).find((s) => s.label === label);
  if (!sc) throw notFound('La escena ' + label + ' no existe en esta película.');
  return sc;
}

export function shotOf(film: FilmV7, label: string) {
  const sc = sceneOf(film, label.slice(0, 3));
  const sh = sc.shots.find((s) => s.label === label);
  if (!sh) throw notFound('La toma ' + label + ' no existe en esta película.');
  return { scene: sc, ...sh };
}

export const shotDirOf = (filmId: string, label: string) => {
  if (!/^E\d{2}-P\d{2}$/.test(label)) throw invalid('Toma inválida.');
  return path.join(v7FilmRoot(filmId), label.toLowerCase());
};

export async function readJsonFile<T>(file: string): Promise<T | null> {
  try { return JSON.parse(await readFile(file, 'utf8')) as T; } catch { return null; }
}

export type StoredReview = { file: string; at: string; puntuacion?: number; coincideConGuion?: number; identidad?: number | null; veredicto?: string; motivo?: string; textoEnPantalla?: boolean; problemas?: Array<{ tipo: string; gravedad: string; descripcion: string; segundo?: number }>; model?: string };

/** Informes de QA ya guardados por el agente revisor (no llama al revisor). */
export async function storedReviews(filmId: string, label: string): Promise<StoredReview[]> {
  const dir = path.join(shotDirOf(filmId, label), 'calidad');
  let names: string[] = [];
  try { names = (await readdir(dir)).filter((n) => n.endsWith('.json')); } catch { return []; }
  const out: StoredReview[] = [];
  for (const n of names) {
    const file = path.join(dir, n);
    const data = await readJsonFile<Omit<StoredReview, 'file' | 'at'>>(file);
    if (!data) continue;
    const at = (await stat(file)).mtime.toISOString();
    out.push({ file: n, at, puntuacion: data.puntuacion, coincideConGuion: data.coincideConGuion, identidad: data.identidad, veredicto: data.veredicto, motivo: data.motivo?.slice(0, 600), textoEnPantalla: data.textoEnPantalla, problemas: data.problemas?.slice(0, 12), model: data.model });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export async function shotFlags(filmId: string, label: string) {
  const dir = shotDirOf(filmId, label);
  return {
    locked: await isLocked(dir),
    removed: await isRemoved(dir),
    gate: await readJsonFile<{ pass: boolean; reasons: string[]; video?: string; fecha?: string }>(path.join(dir, 'puerta.json')),
    continuity: await readJsonFile<{ personajes?: string[]; decorado?: string | null; ancla?: string | null; fecha?: string }>(path.join(dir, 'continuidad.json'))
  };
}

/** Archivos de la carpeta final (montajes), sin rutas absolutas. */
export async function finalCuts(filmId: string) {
  const dir = path.join(v7FilmRoot(filmId), 'final');
  try {
    const names = (await readdir(dir)).filter((n) => n.endsWith('.mp4'));
    const rows = await Promise.all(names.map(async (n) => { const s = await stat(path.join(dir, n)); return { file: 'final/' + n, bytes: s.size, at: s.mtime.toISOString() }; }));
    return rows.sort((a, b) => b.at.localeCompare(a.at));
  } catch { return []; }
}

/** Quita del resultado las frases de autorización del estudio: el modelo cliente nunca debe verlas. */
export function stripAuthorizations<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (k, v) => (/authorization/i.test(k) ? undefined : v))) as T;
}

export function filmSummary(film: FilmV7) {
  const scenes = indexedScenes(film);
  return {
    id: film.id, title: film.title, genre: film.genre, language: film.language, aspectRatio: film.aspectRatio,
    durationMinutes: film.durationMinutes, scenes: scenes.length, shots: scenes.reduce((n, s) => n + s.shots.length, 0),
    characters: film.characters.length, updatedAt: film.updatedAt
  };
}
