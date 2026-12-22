/**
 * BORRADORES DE ANUNCIO: cada tanda de guiones generada desde una ficha se guarda en
 * .data/v7/anuncios/<id>.json. Así elegir una variante no vuelve a pagar la IA, y nada se pierde.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { v7DataRoot } from '@/lib/v7/storage/film-store';
import type { AdBrief } from './ad-brief';
import type { AdScore } from './ad-score';
import type { AdVariant } from './ad-script';

export type AdDraft = {
  id: string;
  createdAt: string;
  model: string;
  brief: AdBrief;
  variants: Array<AdVariant & { score: AdScore }>;
  /** Variante → película creada (para no crear dos veces la misma). */
  created: Record<string, string>;
};

const DRAFT_ID = /^b-\d{14}-[a-f0-9]{6}$/;
const draftsDir = () => path.join(v7DataRoot(), 'anuncios');
const draftPath = (id: string) => {
  if (!DRAFT_ID.test(id)) throw new Error('Borrador inválido.');
  return path.join(draftsDir(), id + '.json');
};

export function newDraftId(now = new Date()) {
  return 'b-' + now.toISOString().replace(/\D/g, '').slice(0, 14) + '-' + randomBytes(3).toString('hex');
}

export async function saveAdDraft(draft: AdDraft) {
  await mkdir(draftsDir(), { recursive: true });
  await writeFile(draftPath(draft.id), JSON.stringify(draft, null, 2) + '\n', { mode: 0o600 });
  return draft;
}

export async function readAdDraft(id: string): Promise<AdDraft> {
  try { return JSON.parse(await readFile(draftPath(id), 'utf8')) as AdDraft; }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Ese borrador ya no existe. Genera los guiones de nuevo.');
    throw e;
  }
}

/** Últimos borradores (más recientes primero). */
export async function listAdDrafts(limit = 10): Promise<AdDraft[]> {
  const names = (await readdir(draftsDir()).catch(() => [] as string[])).filter((n) => DRAFT_ID.test(n.replace(/\.json$/, ''))).sort().reverse().slice(0, limit);
  const out: AdDraft[] = [];
  for (const n of names) { try { out.push(JSON.parse(await readFile(path.join(draftsDir(), n), 'utf8')) as AdDraft); } catch { /* borrador dañado: se ignora */ } }
  return out;
}
