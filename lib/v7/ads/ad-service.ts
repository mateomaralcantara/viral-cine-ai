/**
 * Servicio del MODO ANUNCIO (servidor): genera la tanda de guiones desde la ficha, crea la película vertical
 * de la variante elegida y lista los anuncios del estudio. La producción sigue el flujo normal del estudio.
 */
import { slugKey } from '@/lib/v7/creation/script-breakdown';
import { estimateFilmBudget } from '@/lib/v7/creation/budget-estimate';
import { buildShortFilmBundle, shortFilmStats } from '@/lib/v7/presets/short-film-builder';
import { listV7FilmBundles, saveV7FilmBundle, v7FilmBundleExists } from '@/lib/v7/storage/film-store';
import { googleClient, videoPlatform } from '@/lib/v7/production/scene-veo-engine';
import { readSheet, writeSheet } from '@/lib/v7/production/character-identity';
import type { AdBrief } from './ad-brief';
import { isAdFilm, readAdMeta, type AdMeta } from './ad-film';
import { listAdDrafts, newDraftId, readAdDraft, saveAdDraft, type AdDraft } from './ad-drafts';
import { latestAdFinish, latestAdMaster } from './ad-finisher';
import { scoreAdVariant } from './ad-score';
import { adVariantToSpec, normalizeAdScripts, requestAdScripts } from './ad-script';

/** Presupuesto aproximado de producir una variante (Veo por segundo, fotos, revisión, música y margen). */
export function adBudget(totalSeconds: number, shots: number) {
  return estimateFilmBudget({ seconds: totalSeconds, shots, quality: 'cine' });
}

/** Escribe las variantes con IA (céntimos), las puntúa y guarda el borrador. */
export async function generateAdDraft(brief: AdBrief): Promise<AdDraft> {
  const platform = videoPlatform();
  const ai = googleClient(platform, platform === 'vertex' ? (process.env.V7_QA_LOCATION?.trim() || 'global') : undefined);
  const { raw, model } = await requestAdScripts(ai, brief);
  const variants = normalizeAdScripts(raw).map((v) => ({ ...v, score: scoreAdVariant(v, brief) }));
  // Las mejores primero: el autor ve arriba la que más probabilidades tiene de funcionar.
  variants.sort((a, b) => b.score.score - a.score.score);
  variants.forEach((v, i) => { v.index = i; });
  return saveAdDraft({ id: newDraftId(), createdAt: new Date().toISOString(), model, brief, variants, created: {} });
}

/** Crea la película vertical de una variante (gratis: no llama a ningún proveedor). */
export async function createAdFilm(draftId: string, variantIndex: number) {
  const draft = await readAdDraft(draftId);
  const variant = draft.variants[variantIndex];
  if (!variant) throw new Error('Esa variante no existe en el borrador.');
  const already = draft.created[String(variantIndex)];
  if (already && await v7FilmBundleExists(already)) return { filmId: already, created: false };

  const base = slugKey(`anuncio ${draft.brief.marca} ${variant.formato}`).slice(0, 50);
  let filmId = `film-${base}-v7`;
  for (let n = 2; await v7FilmBundleExists(filmId); n++) filmId = `film-${base}-${n}-v7`;
  const serie = slugKey(`anuncios ${draft.brief.marca}`);
  const meta: AdMeta = {
    version: 1, brief: draft.brief, formato: variant.formato, angulo: variant.angulo, gancho: variant.gancho, ganchoPantalla: variant.ganchoPantalla,
    textos: variant.beats.map((b) => ({ role: b.role, text: b.screenText, seconds: b.seconds })),
    copy: variant.copy, hashtags: variant.hashtags, score: variant.score,
    borrador: { id: draft.id, variante: variantIndex }, creadoEn: new Date().toISOString()
  };
  const title = `${draft.brief.marca} · ${variant.ganchoPantalla || variant.angulo}`.slice(0, 200);
  const spec = adVariantToSpec(variant, draft.brief, { filmId, title, serie, extra: { anuncio: meta } });
  await saveV7FilmBundle(buildShortFilmBundle(spec));
  // Fichas de los personajes con imagen: el autor aprueba su retrato en PERSONAJES (misma cara en todo el anuncio).
  let order = 1;
  for (const c of spec.characters.filter((x) => !/sin imagen/i.test(x.appearance))) {
    if (!(await readSheet(serie, c.key))) {
      await writeSheet(serie, { key: c.key, nombre: c.name, descripcion: c.appearance, vestuarios: {}, voz: null, notas: c.role, aprobado: null, orden: order });
    }
    order++;
  }
  draft.created[String(variantIndex)] = filmId;
  await saveAdDraft(draft);
  const stats = shortFilmStats(spec);
  return { filmId, created: true, stats, budget: adBudget(stats.totalSeconds, stats.shots) };
}

/** Anuncios del estudio con su estado: montaje listo y último acabado. */
export async function listAdFilms() {
  const bundles = (await listV7FilmBundles()).filter((b) => isAdFilm(b.film));
  const out = [];
  for (const b of bundles) {
    const meta = readAdMeta(b.film);
    if (!meta) continue;
    const shots = b.film.acts.flatMap((a) => a.sequences.flatMap((q) => q.scenes.flatMap((s) => s.shots)));
    out.push({
      filmId: b.film.id, title: b.film.title, marca: meta.brief.marca, formato: meta.formato, plataforma: meta.brief.plataforma,
      score: meta.score.score, grade: meta.score.grade, shots: shots.length,
      seconds: shots.reduce((n, s) => n + s.durationSeconds, 0), createdAt: meta.creadoEn,
      montaje: Boolean(await latestAdMaster(b.film.id)), acabado: await latestAdFinish(b.film.id),
      studioUrl: '/v7/films/' + encodeURIComponent(b.film.id) + '?tab=studio'
    });
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export { listAdDrafts };
