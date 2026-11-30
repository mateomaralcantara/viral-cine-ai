/**
 * SINCRONIZAR VOZ: pasa tomas de «voz en off, bocas cerradas» a diálogo en cámara con labios sincronizados.
 *
 *   npm run sincronizar-voz -- <película> --tomas E01-P03,E01-P04            plan (gratis, no cambia nada)
 *   npm run sincronizar-voz -- <película> --tomas E01-P03,E01-P04 --aplicar  guarda el texto nuevo (gratis)
 *
 * Esto NO genera video ni gasta. Después, para regenerar con Veo (con costo):
 *   npm run rehacer -- <película> --tomas ... --hasta N
 * y luego la voz oficial sobre cada diálogo: npm run voces -- <película> --generar  ·  npm run montar -- <película>
 */
import nextEnv from '@next/env';
import { FILM_KEYS } from '../lib/v7/presets/film-registry';
import { readV7FilmBundle, saveV7FilmBundle } from '../lib/v7/storage/film-store';
import { indexedScenes } from '../lib/v7/production/scene-approval-board';
import { estimateShotUsd, savePromptRevision, veoSceneRate } from '../lib/v7/production/scene-veo-engine';
import { lineFits, toLipSyncPrompt } from '../lib/v7/production/lip-sync';

(process.env as Record<string, string>).NODE_ENV ??= 'development';
nextEnv.loadEnvConfig(process.cwd(), true);
const args = process.argv.slice(2);
const key = args.find((a) => FILM_KEYS[a]) ?? '';
const filmId = FILM_KEYS[key];
const option = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const labels = (option('--tomas') ?? '').toUpperCase().split(',').map((x) => x.trim()).filter(Boolean);
if (!filmId || !labels.length) { console.log('Uso: npm run sincronizar-voz -- <película> --tomas E01-P03,E01-P04 [--aplicar]'); process.exit(1); }

async function main() {
  const stored = await readV7FilmBundle(filmId);
  const rate = veoSceneRate();
  const all = indexedScenes(stored.film).flatMap((s) => s.shots);
  let total = 0;
  const todo: Array<{ label: string; prompt: string }> = [];
  console.log(`SINCRONIZAR VOZ · ${stored.film.title}`);
  for (const label of labels) {
    const entry = all.find((x) => x.label === label);
    if (!entry) { console.log(`  ${label}: no existe.`); continue; }
    const { shot } = entry;
    const line = (shot.spokenText ?? '').trim();
    const speaker = stored.film.characters.find((c) => c.id === shot.speakerId);
    if (!line || !speaker) { console.log(`  ${label}: sin frase o sin personaje que hable; se queda como está.`); continue; }
    if (/sin imagen/i.test(speaker.appearance)) { console.log(`  ${label}: ${speaker.name} no tiene imagen (voz sin cuerpo); se queda en off.`); continue; }
    if (!lineFits(line, shot.durationSeconds)) { console.log(`  ${label}: la frase «${line}» no cabe en ${shot.durationSeconds} s; no se convierte.`); continue; }
    const usd = rate ? estimateShotUsd(shot.durationSeconds, rate) : 0;
    total += usd;
    todo.push({ label, prompt: toLipSyncPrompt(shot.visualPrompt, speaker.name, line) });
    console.log(`  ${label}: ${speaker.name} dirá «${line}» en cámara · regenerar costaría ~US$${usd.toFixed(2)}`);
  }
  if (!todo.length) return;
  if (!args.includes('--aplicar')) { console.log(`\nNO SE CAMBIÓ NADA (plan). Regenerar las ${todo.length} costaría ~US$${total.toFixed(2)}. Para guardar el texto nuevo (gratis): añade --aplicar`); return; }
  for (const t of todo) {
    const entry = indexedScenes(stored.film).flatMap((s) => s.shots).find((x) => x.label === t.label)!;
    entry.shot.visualPrompt = t.prompt;
    entry.shot.metadata = { ...(entry.shot.metadata ?? {}), voiceOver: false, onCameraDialogue: true, lipsyncStatus: 'native-veo' };
  }
  await saveV7FilmBundle({ ...stored, savedAt: undefined });
  for (const t of todo) await savePromptRevision(filmId, t.label, t.prompt);
  console.log(`\nGuardado en ${todo.length} tomas (gratis). El video actual NO se tocó.\nSiguiente (con costo ~US$${total.toFixed(2)}): npm run rehacer -- ${key} --tomas ${todo.map((t) => t.label).join(',')} --hasta ${Math.ceil(total)}`);
}

try { await main(); } catch (e) { console.error('\nERROR: ' + (e instanceof Error ? e.message : String(e))); process.exit(1); }
