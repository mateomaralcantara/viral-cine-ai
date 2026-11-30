/**
 * SINCRONIZACIÓN DE VOZ (labios): convierte una toma de «voz en off con bocas cerradas» en una toma
 * donde el personaje DICE la frase en cámara (Veo mueve los labios) y después la voz oficial
 * (ElevenLabs) se aplica sobre ese audio, así que labios y voz quedan alineados.
 * Funciones puras: no tocan disco ni gastan nada.
 */
import { speechSeconds } from '@/lib/v7/production/film-voice-mix';

const CLOSED_MOUTHS = /Bocas? cerradas?[^.]*\.\s*/i;

/** Reescribe el prompt: fuera «bocas cerradas», dentro la frase entre «» dicha por el personaje. */
export function toLipSyncPrompt(prompt: string, speakerName: string, line: string) {
  const say = `${speakerName} dice en español, con voz natural y contenida: «${line.trim()}». Labios sincronizados con la frase.`;
  if (CLOSED_MOUTHS.test(prompt)) return prompt.replace(CLOSED_MOUTHS, say + ' ').replace(/[ \t]+\n/g, '\n').trim() + '\n';
  return prompt.trim() + '\n' + say + '\n';
}

/** ¿La frase cabe dentro de la toma (con margen para respirar)? */
export function lineFits(line: string, seconds: number) {
  return speechSeconds(line) + 0.6 <= seconds;
}
