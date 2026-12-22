/**
 * Datos de anuncio guardados dentro de la película (film.metadata.anuncio): la ficha, la variante
 * elegida (gancho, textos en pantalla, copy, hashtags) y su puntuación. Funciones puras.
 */
import type { AdBrief } from './ad-brief';
import type { AdBeatRole, AdFormatKey } from './ad-formats';
import type { AdScore } from './ad-score';

export type AdMeta = {
  version: 1;
  brief: AdBrief;
  formato: AdFormatKey;
  angulo: string;
  gancho: string;
  ganchoPantalla: string;
  /** Texto en pantalla de cada toma, en orden (vacío = sin texto). */
  textos: Array<{ role: AdBeatRole; text: string; seconds: number }>;
  copy: string;
  hashtags: string[];
  score: AdScore;
  borrador: { id: string; variante: number };
  creadoEn: string;
};

type WithMetadata = { metadata?: Record<string, unknown> | null };

export function isAdFilm(film: WithMetadata | null | undefined) {
  return film?.metadata?.format === 'anuncio';
}

export function readAdMeta(film: WithMetadata | null | undefined): AdMeta | null {
  const m = film?.metadata?.anuncio as AdMeta | undefined;
  return isAdFilm(film) && m && m.version === 1 && m.brief ? m : null;
}
