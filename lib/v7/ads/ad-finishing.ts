/**
 * ACABADO PARA REDES (funciones puras): subtítulos grandes por bloques de pocas palabras, texto del gancho
 * en los primeros segundos y llamada a la acción al final, dentro de las zonas seguras de TikTok, Reels y Shorts.
 * Genera los archivos .ass (subtítulos con estilo) y los argumentos de FFmpeg; no ejecuta nada.
 */
import type { SubtitleCue } from '@/lib/v7/production/film-voice-mix';
import { AD_PLATFORMS, brandColors, type AdBrief } from './ad-brief';
import type { AdMeta } from './ad-film';

export type AdCanvasKey = '9:16' | '4:5' | '1:1';
export type AdCanvas = { key: AdCanvasKey; width: number; height: number; file: string; use: string };

export const AD_CANVASES: Record<AdCanvasKey, AdCanvas> = {
  '9:16': { key: '9:16', width: 1080, height: 1920, file: 'anuncio-9x16.mp4', use: 'TikTok, Reels, Shorts, historias' },
  '4:5': { key: '4:5', width: 1080, height: 1350, file: 'anuncio-4x5.mp4', use: 'Feed de Instagram y Facebook' },
  '1:1': { key: '1:1', width: 1080, height: 1080, file: 'anuncio-1x1.mp4', use: 'Feed cuadrado y anuncios de Meta' }
};

/** Volumen estándar de redes (-14 LUFS) con pico seguro. */
export const AD_LOUDNESS = 'loudnorm=I=-14:TP=-1:LRA=11,aresample=48000';
/** Segundos del texto del gancho y de la tarjeta final. */
export const HOOK_SECONDS = 2.8;
export const CTA_SECONDS = 3;

// ---------------------------------------------------------------- subtítulos (SRT de entrada)

const srtSeconds = (t: string) => {
  const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(t);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0').slice(0, 3)) / 1000 : NaN;
};

/** Lee un .srt (el que escribe el montaje) en bloques con tiempo. */
export function parseSrt(text: string): SubtitleCue[] {
  return text.replace(/\r/g, '').split(/\n{2,}/).map((block) => {
    const lines = block.trim().split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) return null;
    const [a, b] = lines[at].split('-->');
    const cue = { start: srtSeconds(a), end: srtSeconds(b), text: lines.slice(at + 1).join(' ').replace(/\s+/g, ' ').trim() };
    return Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.end > cue.start && cue.text ? cue : null;
  }).filter((c): c is SubtitleCue => c !== null);
}

/**
 * Subtítulos de redes: cada bloque se parte en trozos de pocas palabras (se leen de un vistazo),
 * repartiendo el tiempo según la longitud de cada trozo.
 */
export function socialCaptions(cues: SubtitleCue[], maxWords = 4, maxChars = 22): SubtitleCue[] {
  const out: SubtitleCue[] = [];
  for (const cue of cues) {
    const words = cue.text.split(/\s+/).filter(Boolean);
    const chunks: string[] = [];
    let cur: string[] = [];
    for (const w of words) {
      const next = [...cur, w];
      if (cur.length && (next.length > maxWords || next.join(' ').length > maxChars)) { chunks.push(cur.join(' ')); cur = [w]; } else cur = next;
    }
    if (cur.length) chunks.push(cur.join(' '));
    const total = chunks.reduce((n, c) => n + c.length, 0) || 1;
    let t = cue.start;
    chunks.forEach((c, i) => {
      const end = i === chunks.length - 1 ? cue.end : t + (cue.end - cue.start) * (c.length / total);
      out.push({ start: round(t), end: round(end), text: c });
      t = end;
    });
  }
  return out;
}

// ---------------------------------------------------------------- .ass con estilo

const round = (n: number) => Math.round(n * 100) / 100;
const assTime = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), sec = Math.floor((cs % 6000) / 100), c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
};
/** #RRGGBB → color ASS (&HAABBGGRR). */
export function assColor(hex: string, alpha = 0) {
  const h = hex.replace('#', '');
  return `&H${alpha.toString(16).padStart(2, '0').toUpperCase()}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
}
/** Texto seguro para ASS (sin llaves ni barras invertidas que el formato interpretaría). */
export const assText = (t: string) => t.replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim();

/** Elige texto oscuro o claro según el fondo (contraste legible). */
export function readableOn(hex: string) {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111111' : '#FFFFFF';
}

export type AdOverlayInput = {
  hookText: string;
  cta: string;
  brand: string;
  contact?: string;
  colors: { primary: string; secondary: string };
  captions: SubtitleCue[];
  durationSeconds: number;
};

export function overlayInputFor(meta: AdMeta, captions: SubtitleCue[], durationSeconds: number): AdOverlayInput {
  const brief: AdBrief = meta.brief;
  return { hookText: meta.ganchoPantalla, cta: brief.cta, brand: brief.marca, contact: brief.contacto, colors: brandColors(brief), captions, durationSeconds };
}

/**
 * Archivo .ass para un formato. Zonas seguras (TikTok/Reels): arriba ~12 % y abajo ~22 % los tapa la interfaz,
 * y a la derecha están los botones. Subtítulos a ~68 % de la altura; gancho arriba; tarjeta final centrada.
 */
export function buildAdAss(input: AdOverlayInput, canvas: AdCanvas) {
  const { width: W, height: H } = canvas;
  const tall = H / W > 1.5;
  const capSize = Math.round(W * (tall ? 0.07 : 0.06));
  const hookSize = Math.round(W * (tall ? 0.072 : 0.064));
  const ctaSize = Math.round(W * 0.075);
  const marginL = Math.round(W * 0.08), marginR = Math.round(W * (tall ? 0.15 : 0.08));
  const capMarginV = Math.round(H * (tall ? 0.3 : 0.14));
  const hookMarginV = Math.round(H * (tall ? 0.15 : 0.08));
  const primary = input.colors.primary, onPrimary = readableOn(primary);
  const style = (name: string, size: number, fg: string, outline: string, back: string, border: number, outlineW: number, align: number, mv: number) =>
    `Style: ${name},Arial,${size},${fg},${fg},${outline},${back},-1,0,0,0,100,100,0,0,${border},${outlineW},${border === 3 ? 0 : 2},${align},${marginL},${marginR},${mv},1`;
  const header = [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${W}`, `PlayResY: ${H}`, 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    style('Caption', capSize, assColor('#FFFFFF'), assColor('#000000'), assColor('#000000', 0x60), 1, Math.max(3, Math.round(capSize * 0.08)), 2, capMarginV),
    style('Hook', hookSize, assColor(onPrimary), assColor(primary), assColor(primary), 3, Math.round(hookSize * 0.28), 8, hookMarginV),
    style('Cta', ctaSize, assColor(onPrimary), assColor(primary), assColor(primary), 3, Math.round(ctaSize * 0.3), 5, 0),
    style('Brand', Math.round(ctaSize * 0.62), assColor('#FFFFFF'), assColor('#000000'), assColor('#000000', 0x60), 1, 4, 5, 0),
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ];
  const events: string[] = [];
  const ev = (start: number, end: number, styleName: string, text: string, layer = 0) => {
    if (end - start < 0.15 || !text) return;
    events.push(`Dialogue: ${layer},${assTime(start)},${assTime(end)},${styleName},,0,0,0,,${text}`);
  };
  const ctaStart = Math.max(HOOK_SECONDS, input.durationSeconds - CTA_SECONDS);
  const hook = assText(input.hookText);
  if (hook) ev(0, Math.min(HOOK_SECONDS, input.durationSeconds), 'Hook', `{\\fad(120,200)}${hook}`, 2);
  // Durante la tarjeta final no se ponen subtítulos (taparían la llamada a la acción).
  for (const c of input.captions) {
    const end = Math.min(c.end, ctaStart);
    if (end > c.start) ev(c.start, end, 'Caption', assText(c.text), 1);
  }
  const cta = assText(input.cta);
  ev(ctaStart, input.durationSeconds, 'Cta', `{\\fad(200,0)\\pos(${Math.round(W / 2)},${Math.round(H * 0.46)})}${cta}`, 3);
  const brandLine = assText([input.brand, input.contact].filter(Boolean).join(' · '));
  ev(ctaStart + 0.2, input.durationSeconds, 'Brand', `{\\fad(250,0)\\pos(${Math.round(W / 2)},${Math.round(H * 0.46 + ctaSize * 1.9)})}${brandLine}`, 3);
  return [...header, ...events].join('\n') + '\n';
}

// ---------------------------------------------------------------- FFmpeg

/** Filtro de video: el original vertical llena 9:16; en 4:5 y 1:1 va centrado sobre su propia imagen desenfocada. */
export function adVideoFilter(canvas: AdCanvas, assFile: string) {
  const { width: W, height: H } = canvas;
  const ass = `ass=${assFile}`;
  if (canvas.key === '9:16') return `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},setsar=1,${ass},format=yuv420p[v]`;
  return `[0:v]split=2[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=24:2,eq=brightness=-0.15[bg];` +
    `[b]scale=-2:${H}:flags=lanczos,setsar=1[fg];[bg][fg]overlay=x=(W-w)/2:y=0,${ass},format=yuv420p[v]`;
}

/** Argumentos de FFmpeg para un formato (se ejecuta con cwd = carpeta de salida, para rutas simples en el filtro). */
export function adFfmpegArgs(source: string, canvas: AdCanvas, assFile: string, hasAudio: boolean) {
  return [
    '-nostdin', '-v', 'error', '-y', '-i', source,
    ...(hasAudio ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
    '-filter_complex', adVideoFilter(canvas, assFile) + `;[${hasAudio ? '0:a:0' : '1:a'}]${AD_LOUDNESS}[a]`,
    '-map', '[v]', '-map', '[a]', '-shortest',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-movflags', '+faststart', canvas.file
  ];
}

// ---------------------------------------------------------------- paquete de publicación (para CAPTIA)

export type AdPackage = {
  schema: 'viralcine.anuncio/1';
  titulo: string; marca: string; producto: string; plataforma: string; formato: string;
  duracionSegundos: number; creadoEn: string;
  archivos: Array<{ formato: AdCanvasKey; archivo: string; ancho: number; alto: number; uso: string }>;
  publicacion: { copy: string; hashtags: string[]; cta: string; contacto?: string; textoCompleto: string };
  divulgacionIA: { contenidoGeneradoConIA: true; nota: string };
  derechos: { personajesFicticios: true; musica: string; nota: string };
  puntuacion: { score: number; grade: string };
  origen: { filmId: string; episodio: string };
};

export function buildAdPackage(input: {
  filmId: string; title: string; meta: AdMeta; episode: string; durationSeconds: number; canvases: AdCanvas[]; hasMusic: boolean; now?: string;
}): AdPackage {
  const { meta } = input;
  const hashtags = meta.hashtags.map((h) => '#' + h.replace(/^#+/, ''));
  return {
    schema: 'viralcine.anuncio/1',
    titulo: input.title, marca: meta.brief.marca, producto: meta.brief.producto,
    plataforma: AD_PLATFORMS[meta.brief.plataforma].label, formato: meta.formato,
    duracionSegundos: Math.round(input.durationSeconds * 10) / 10, creadoEn: input.now ?? new Date().toISOString(),
    archivos: input.canvases.map((c) => ({ formato: c.key, archivo: c.file, ancho: c.width, alto: c.height, uso: c.use })),
    publicacion: {
      copy: meta.copy, hashtags, cta: meta.brief.cta, ...(meta.brief.contacto ? { contacto: meta.brief.contacto } : {}),
      textoCompleto: [meta.copy, hashtags.join(' ')].filter(Boolean).join('\n\n')
    },
    divulgacionIA: { contenidoGeneradoConIA: true, nota: 'Activa la etiqueta de contenido generado con IA al publicar (TikTok, Meta y YouTube la exigen para video realista).' },
    derechos: { personajesFicticios: true, musica: input.hasMusic ? 'Música original generada para el anuncio' : 'Sin música', nota: 'Personajes ficticios creados con IA. No uses caras, voces ni marcas de terceros sin permiso.' },
    puntuacion: { score: meta.score.score, grade: meta.score.grade },
    origen: { filmId: input.filmId, episodio: input.episode }
  };
}
