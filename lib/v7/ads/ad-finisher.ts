/**
 * Ejecuta el acabado para redes de un anuncio (local, gratis, sin proveedores):
 * toma el último montaje completo del anuncio y su .srt, y escribe en <película>/anuncio/<fecha>/
 * las versiones 9:16, 4:5 y 1:1 con subtítulos, gancho y llamada a la acción, más paquete.json y publicacion.txt.
 */
import { execFile } from 'node:child_process';
import { access, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { readV7FilmBundle, v7FilmRoot } from '@/lib/v7/storage/film-store';
import { readAdMeta } from './ad-film';
import { AD_CANVASES, adFfmpegArgs, buildAdAss, buildAdPackage, overlayInputFor, parseSrt, socialCaptions, type AdCanvasKey, type AdPackage } from './ad-finishing';

const run = promisify(execFile);
const exists = (f: string) => access(f).then(() => true, () => false);
const FINISH_DIR = /^\d{14}$/;
export const AD_OUTPUT_FILES = ['anuncio-9x16.mp4', 'anuncio-4x5.mp4', 'anuncio-1x1.mp4', 'paquete.json', 'publicacion.txt'] as const;

/** Último montaje completo de la película (el que escribe «Montar el episodio»), sin avances ni versiones subtituladas. */
export async function latestAdMaster(filmId: string) {
  const dir = path.join(v7FilmRoot(filmId), 'final');
  const files = (await readdir(dir).catch(() => [] as string[]))
    .filter((f) => f.endsWith('.mp4') && !f.startsWith('avance-') && !f.includes('-subtitulada')).sort();
  return files.length ? path.join(dir, files[files.length - 1]) : null;
}

async function probe(file: string) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', file], { maxBuffer: 1 << 20 });
  const data = JSON.parse(stdout) as { format?: { duration?: string }; streams?: Array<{ codec_type?: string }> };
  return { duration: Number(data.format?.duration || 0), hasAudio: (data.streams ?? []).some((s) => s.codec_type === 'audio') };
}

export type AdFinishResult = { folder: string; files: Array<{ name: string; bytes: number }>; package: AdPackage; captions: number; durationSeconds: number };

export async function finishAd(filmId: string, opts: { canvases?: AdCanvasKey[] } = {}): Promise<AdFinishResult> {
  const { film } = await readV7FilmBundle(filmId);
  const meta = readAdMeta(film);
  if (!meta) throw new Error('Esta película no es un anuncio (créala desde ANUNCIOS).');
  const master = await latestAdMaster(filmId);
  if (!master) throw new Error('Todavía no hay montaje del anuncio. En el estudio, aprueba las tomas y pulsa «Montar el episodio completo».');
  const info = await probe(master);
  if (!(info.duration > 1)) throw new Error('El montaje del anuncio no es un MP4 válido.');
  const srt = master.replace(/\.mp4$/, '.srt');
  const captions = (await exists(srt)) ? socialCaptions(parseSrt(await readFile(srt, 'utf8'))) : [];
  const overlay = overlayInputFor(meta, captions, info.duration);

  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const folder = path.join(v7FilmRoot(filmId), 'anuncio', stamp);
  await mkdir(folder, { recursive: true });
  const canvases = (opts.canvases?.length ? opts.canvases : (['9:16', '4:5', '1:1'] as AdCanvasKey[])).map((k) => AD_CANVASES[k]);
  try {
    for (const canvas of canvases) {
      const assFile = canvas.file.replace(/\.mp4$/, '.ass');
      await writeFile(path.join(folder, assFile), buildAdAss(overlay, canvas), 'utf8');
      await run('ffmpeg', adFfmpegArgs(master, canvas, assFile, info.hasAudio), { cwd: folder, maxBuffer: 1 << 24, timeout: 600000 });
      await rm(path.join(folder, assFile), { force: true });
    }
  } catch (e) {
    await rm(folder, { recursive: true, force: true });
    throw new Error('El acabado falló en FFmpeg: ' + String((e as Error)?.message ?? e).replace(/\s+/g, ' ').slice(0, 300));
  }
  const hasMusic = (await readdir(path.join(v7FilmRoot(filmId), 'musica')).catch(() => [] as string[])).some((f) => /\.(mp3|wav|m4a)$/i.test(f));
  const pkg = buildAdPackage({ filmId, title: film.title, meta, episode: path.basename(master), durationSeconds: info.duration, canvases, hasMusic });
  await writeFile(path.join(folder, 'paquete.json'), JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  await writeFile(path.join(folder, 'publicacion.txt'), pkg.publicacion.textoCompleto + '\n', 'utf8');
  const files: AdFinishResult['files'] = [];
  for (const name of AD_OUTPUT_FILES) {
    const f = path.join(folder, name);
    if (await exists(f)) files.push({ name, bytes: (await stat(f)).size });
  }
  return { folder: stamp, files, package: pkg, captions: captions.length, durationSeconds: info.duration };
}

/** Último acabado hecho (carpeta y archivos), para mostrarlo y descargarlo. */
export async function latestAdFinish(filmId: string) {
  const root = path.join(v7FilmRoot(filmId), 'anuncio');
  const dirs = (await readdir(root).catch(() => [] as string[])).filter((d) => FINISH_DIR.test(d)).sort();
  const last = dirs[dirs.length - 1];
  if (!last) return null;
  const files: Array<{ name: string; bytes: number }> = [];
  for (const name of AD_OUTPUT_FILES) {
    const f = path.join(root, last, name);
    if (await exists(f)) files.push({ name, bytes: (await stat(f)).size });
  }
  return { folder: last, files };
}

/** Ruta de un archivo del último acabado (solo nombres conocidos: nada de rutas arbitrarias). */
export async function adFinishFile(filmId: string, name: string) {
  if (!(AD_OUTPUT_FILES as readonly string[]).includes(name)) return null;
  const last = await latestAdFinish(filmId);
  if (!last || !last.files.some((f) => f.name === name)) return null;
  return path.join(v7FilmRoot(filmId), 'anuncio', last.folder, name);
}
