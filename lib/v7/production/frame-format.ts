/**
 * FORMATO DE IMAGEN de una película: horizontal 16:9 (cine) o vertical 9:16 (anuncios, Reels, TikTok, Shorts).
 * Todo lo que genera o monta imagen (Veo, fotos de partida, fotos del autor, montaje) pregunta aquí
 * en vez de dar por hecho 1280×720. Funciones puras salvo `filmFrameFormat`, que lee el guion guardado.
 */
import { readV7FilmBundle } from '@/lib/v7/storage/film-store';

export type FrameRatio = '16:9' | '9:16';
export type FrameFormat = { ratio: FrameRatio; width: number; height: number; label: string };

/** Veo genera 720p en estos dos formatos (1280×720 o 720×1280). */
export const FRAME_FORMATS: Record<FrameRatio, FrameFormat> = {
  '16:9': { ratio: '16:9', width: 1280, height: 720, label: 'horizontal 16:9' },
  '9:16': { ratio: '9:16', width: 720, height: 1280, label: 'vertical 9:16' }
};

/** Formato de una película: vertical solo si su guion lo pide; cualquier otro caso es 16:9 (lo de siempre). */
export function frameFormatOf(film: { aspectRatio?: string } | null | undefined): FrameFormat {
  return film?.aspectRatio === '9:16' ? FRAME_FORMATS['9:16'] : FRAME_FORMATS['16:9'];
}

/** Lee el formato de la película guardada (si no se puede leer, 16:9). */
export async function filmFrameFormat(filmId: string): Promise<FrameFormat> {
  try { return frameFormatOf((await readV7FilmBundle(filmId)).film); } catch { return FRAME_FORMATS['16:9']; }
}

/** Llena el cuadro recortando lo que sobre (fotos y fotogramas de partida). */
export const fillFrameFilter = (f: FrameFormat) =>
  `scale=${f.width}:${f.height}:force_original_aspect_ratio=increase,crop=${f.width}:${f.height}`;

/** Cabe entero en el cuadro con bandas negras si hace falta (montaje: nunca se corta una toma). */
export const fitFrameFilter = (f: FrameFormat) =>
  `scale=${f.width}:${f.height}:force_original_aspect_ratio=decrease,pad=${f.width}:${f.height}:(ow-iw)/2:(oh-ih)/2`;

/** Cómo describir el cuadro en las instrucciones a los modelos de imagen. */
export const framePromptLabel = (f: FrameFormat) => (f.ratio === '9:16'
  ? '9:16 vertical, encuadre para móvil con el sujeto centrado'
  : '16:9');
