/**
 * Film Context Manager: memoria cinematográfica compartida entre ChatGPT, Claude y el estudio.
 * Todo pasa por el bundle V7 existente (`.data/v7/films/<id>/bundle.json`), con:
 *  - control de acceso por organización, usuario y película (aislamiento entre clientes);
 *  - versionado: cada cambio guarda la versión anterior completa y una entrada en el historial de decisiones;
 *  - concurrencia optimista (expectedSavedAt) y exclusión mutua por película.
 */
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { listV7FilmBundles, readV7FilmBundle, saveV7FilmBundle, v7FilmBundleExists, type StoredFilmBundle } from '@/lib/v7/storage/film-store';
import type { McpContext } from './context';
import { forbidden, McpToolError, notFound } from './errors';
import { filmAclFor, readFilmAcl, roleInFilm, type Role } from './permissions';
import { appendLine, mcpPath, readJson, readLines, withLock, writeJson } from './store';

export type DecisionEntry = { at: string; filmId: string; userId: string; clientId: string; action: string; summary: string; version: number; prevSavedAt?: string; newSavedAt?: string };

const WRITE_ROLES: Role[] = ['owner', 'productor', 'director', 'guionista'];

export async function filmRole(ctx: McpContext, filmId: string): Promise<Role | null> {
  if (ctx.films && !ctx.films.includes(filmId)) return null;
  return roleInFilm({ id: ctx.userId, orgId: ctx.orgId, role: ctx.role }, filmId);
}

export async function requireFilmAccess(ctx: McpContext, filmId: string, need: 'read' | 'write') {
  if (!(await v7FilmBundleExists(filmId).catch(() => false))) throw notFound('No existe la película ' + filmId + '.');
  const role = await filmRole(ctx, filmId);
  // Misma respuesta para «no existe» y «no es tuya»: no se filtra la existencia de películas ajenas.
  if (!role) throw notFound('No existe la película ' + filmId + '.');
  if (need === 'write' && !WRITE_ROLES.includes(role)) throw forbidden('Tu rol (' + role + ') no permite modificar esta película.');
  return role;
}

export async function accessibleFilms(ctx: McpContext): Promise<StoredFilmBundle[]> {
  const all = await listV7FilmBundles();
  const acl = await readFilmAcl();
  const out: StoredFilmBundle[] = [];
  for (const b of all) {
    if (ctx.films && !ctx.films.includes(b.film.id)) continue;
    const a = acl[b.film.id] ?? { orgId: 'estudio' };
    if (a.orgId === ctx.orgId || a.members?.[ctx.userId]) out.push(b);
  }
  return out;
}

export async function readFilm(ctx: McpContext, filmId: string) {
  await requireFilmAccess(ctx, filmId, 'read');
  return readV7FilmBundle(filmId);
}

const versionsDir = (filmId: string) => mcpPath('versions', filmId);
const decisionsFile = (filmId: string) => mcpPath('decisions', filmId + '.jsonl');

async function nextVersionNumber(filmId: string) {
  try {
    const files = await readdir(versionsDir(filmId));
    return files.filter((f) => /^v\d+\.json$/.test(f)).length + 1;
  } catch { return 1; }
}

/**
 * Modifica el bundle de una película de forma versionada y auditable.
 * `mutate` recibe una copia y devuelve el bundle nuevo (se valida con el esquema V7 al guardar).
 */
export async function mutateFilm(ctx: McpContext, filmId: string, action: string, summary: string,
  mutate: (bundle: StoredFilmBundle) => StoredFilmBundle | Promise<StoredFilmBundle>, opts: { expectedSavedAt?: string } = {}) {
  await requireFilmAccess(ctx, filmId, 'write');
  return withLock('film:' + filmId, async () => {
    const current = await readV7FilmBundle(filmId);
    if (opts.expectedSavedAt && opts.expectedSavedAt !== current.savedAt) {
      throw new McpToolError('conflict', 'La película cambió desde tu última lectura (savedAt ' + current.savedAt + '). Vuelve a leerla y reintenta.', { currentSavedAt: current.savedAt });
    }
    const version = await nextVersionNumber(filmId);
    await writeJson(mcpPath('versions', filmId, 'v' + version + '.json'), { version, savedBy: ctx.userId, action, previous: current });
    const draft = structuredClone(current);
    const next = await mutate(draft);
    const nowIso = new Date().toISOString();
    next.film.updatedAt = nowIso;
    const saved = await saveV7FilmBundle({ ...next, savedAt: nowIso });
    const entry: DecisionEntry = { at: nowIso, filmId, userId: ctx.userId, clientId: ctx.clientId, action, summary: summary.slice(0, 500), version, prevSavedAt: current.savedAt, newSavedAt: saved.savedAt };
    await appendLine(decisionsFile(filmId), JSON.stringify(entry));
    return { bundle: saved, version };
  });
}

export async function decisionHistory(filmId: string, limit = 50): Promise<DecisionEntry[]> {
  const lines = await readLines(decisionsFile(filmId));
  return lines.slice(-Math.max(1, Math.min(500, limit))).map((l) => JSON.parse(l) as DecisionEntry).reverse();
}

export async function recordDecision(ctx: McpContext, filmId: string, action: string, summary: string) {
  const entry: DecisionEntry = { at: new Date().toISOString(), filmId, userId: ctx.userId, clientId: ctx.clientId, action, summary: summary.slice(0, 500), version: 0 };
  await appendLine(decisionsFile(filmId), JSON.stringify(entry));
  return entry;
}

// ---------- guiones versionados ----------

export type ScriptVersion = { version: number; title: string; text: string; sha256: string; author: string; clientId: string; note: string; at: string };
const scriptFile = (filmId: string) => mcpPath('scripts', filmId + '.json');

export async function readScripts(filmId: string): Promise<ScriptVersion[]> {
  return readJson<ScriptVersion[]>(scriptFile(filmId), []);
}

export async function appendScriptVersion(ctx: McpContext, filmId: string, input: { title: string; text: string; note: string }, expectedVersion?: number) {
  await requireFilmAccess(ctx, filmId, 'write');
  return withLock(scriptFile(filmId), async () => {
    const all = await readScripts(filmId);
    const latest = all[all.length - 1];
    if (expectedVersion !== undefined && (latest?.version ?? 0) !== expectedVersion) {
      throw new McpToolError('conflict', `El guion va por la versión ${latest?.version ?? 0}, no ${expectedVersion}. Léelo de nuevo.`, { currentVersion: latest?.version ?? 0 });
    }
    const sha256 = createHash('sha256').update(input.text).digest('hex');
    if (latest && latest.sha256 === sha256 && latest.title === input.title) return { version: latest, unchanged: true };
    const version: ScriptVersion = { version: (latest?.version ?? 0) + 1, title: input.title, text: input.text, sha256, author: ctx.userId, clientId: ctx.clientId, note: input.note, at: new Date().toISOString() };
    await writeJson(scriptFile(filmId), [...all, version]);
    await recordDecision(ctx, filmId, 'script.version', `Guion v${version.version}: ${input.note || input.title}`);
    return { version, unchanged: false };
  });
}

export async function filmOrg(filmId: string) { return (await filmAclFor(filmId)).orgId; }
