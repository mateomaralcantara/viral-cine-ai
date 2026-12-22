import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseAdBrief, type AdBrief } from '../lib/v7/ads/ad-brief';
import { readAdMeta, type AdMeta } from '../lib/v7/ads/ad-film';
import { AD_CANVASES, assColor, buildAdAss, buildAdPackage, parseSrt, readableOn, socialCaptions } from '../lib/v7/ads/ad-finishing';
import { scoreAdVariant } from '../lib/v7/ads/ad-score';
import { adVariantToSpec, buildAdScriptPrompt, normalizeAdScripts, type AdVariant } from '../lib/v7/ads/ad-script';
import { buildShortFilmBundle } from '../lib/v7/presets/short-film-builder';
import { FRAME_FORMATS, fillFrameFilter, fitFrameFilter, frameFormatOf } from '../lib/v7/production/frame-format';

const run = promisify(execFile);

const BRIEF_INPUT = {
  marca: 'MonseoWeb', producto: 'Página web profesional en 7 días',
  descripcion: 'Diseñamos la web de tu negocio lista para vender por WhatsApp en una semana.',
  aspectoProducto: 'web blanca y azul abierta en un portátil plateado',
  publico: 'Dueños de negocios locales', dolor: 'Nadie los encuentra en Google', beneficio: 'Más clientes por WhatsApp',
  prueba: '120 negocios atendidos', cta: 'Escríbenos por WhatsApp', contacto: '@monseoweb',
  plataforma: 'tiktok', duracion: 30, formatos: ['problema-solucion', 'ugc-testimonio'], variantes: 2, colorPrimario: 'ffd400'
};
const brief = (() => { const r = parseAdBrief(BRIEF_INPUT); if (!r.ok) throw new Error(r.errors.join(', ')); return r.brief; })();

const RAW = {
  variantes: [{
    formato: 'ugc-testimonio', angulo: 'Dueña de cafetería cuenta cómo llegaron clientes', gancho: '¿Tu negocio no aparece en Google?', ganchoPantalla: 'Nadie te encuentra en Google',
    estilo: 'Video casero fotorrealista', lugar: 'una cafetería luminosa', vestuario: 'delantal verde', musicaPrompt: 'upbeat',
    personajes: [{ clave: 'Ana', nombre: 'Ana', edad: 34, rol: 'Dueña', apariencia: 'mujer de pelo rizado castaño', voz: 'cálida', tieneImagen: true }],
    tomas: [
      { rol: 'gancho', tipo: 'dialogo', personaje: 'ana', frase: '¿Tu negocio no aparece en Google?', textoPantalla: 'Nadie te encuentra', camara: 'Primer plano', descripcion: 'Ana mira a cámara detrás del mostrador', segundos: 4, muestraProducto: false },
      { rol: 'problema', tipo: 'voz', personaje: 'ana', frase: 'Yo tenía la cafetería vacía y nadie me encontraba en internet, ni siquiera los vecinos del barrio que pasaban cada mañana por la puerta camino del trabajo y de la escuela.', textoPantalla: '', camara: 'Plano medio', descripcion: 'Ana limpia mesas vacías', segundos: 6, muestraProducto: false },
      { rol: 'solucion', tipo: 'imagen', personaje: '', frase: '', textoPantalla: 'Web en 7 días', camara: 'Detalle', descripcion: 'Ana abre su web nueva en el portátil', segundos: 4, muestraProducto: true },
      { rol: 'prueba', tipo: 'voz', personaje: 'narrador', frase: 'MonseoWeb ya ayudó a 120 negocios.', textoPantalla: '120 negocios', camara: 'Plano medio', descripcion: 'La cafetería llena de clientes', segundos: 4, muestraProducto: false },
      { rol: 'cta', tipo: 'dialogo', personaje: 'ana', frase: 'Escríbele a MonseoWeb por WhatsApp.', textoPantalla: 'Escríbenos', camara: 'Primer plano', descripcion: 'Ana sonríe a cámara', segundos: 4, muestraProducto: false }
    ],
    copy: 'Tu negocio merece que lo encuentren. Escríbenos por WhatsApp.', hashtags: ['#webs', 'negocios locales', 'whatsapp']
  }, { formato: 'inventado', tomas: [] }]
};

test('ficha: valida, completa valores por defecto y explica los errores', () => {
  assert.equal(brief.colorPrimario, '#FFD400');
  assert.equal(brief.idioma, 'es');
  assert.equal(brief.oferta, undefined, 'los campos vacíos opcionales quedan sin valor');
  const bad = parseAdBrief({ marca: 'X' });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.ok(bad.errors.some((e) => e.startsWith('marca')));
});

test('prompt del guionista: usa solo datos de la ficha y las reglas de redes', () => {
  const p = buildAdScriptPrompt(brief);
  assert.match(p, /TikTok/);
  assert.match(p, /120 negocios atendidos/);
  assert.match(p, /NUNCA texto, letras, logotipos/);
  assert.match(p, /entre 27 y 33/);
});

test('normalizeAdScripts: descarta variantes vacías, parte frases largas y añade el narrador', () => {
  const [v, ...rest] = normalizeAdScripts(RAW);
  assert.equal(rest.length, 0);
  assert.equal(v.formato, 'ugc-testimonio');
  assert.ok(v.characters.some((c) => c.key === 'narrador' && !c.image));
  const problem = v.beats.filter((b) => b.role === 'problema');
  assert.ok(problem.length >= 2, 'la frase larga en off se reparte en varias tomas');
  assert.equal(problem[1].screenText, '', 'el texto en pantalla solo va en la primera parte');
  assert.deepEqual(v.hashtags, ['webs', 'negocioslocales', 'whatsapp']);
  assert.equal(v.totalSeconds, v.beats.reduce((n, b) => n + b.seconds, 0));
  assert.throws(() => normalizeAdScripts({ variantes: [] }), /ningún guion/);
});

function sampleVariant(): AdVariant { return normalizeAdScripts(RAW)[0]; }

test('puntuación: un buen guion saca nota alta; sin llamada a la acción y con promesas de riesgo baja', () => {
  const good = scoreAdVariant(sampleVariant(), brief);
  assert.ok(good.score >= 85, 'nota ' + good.score + ' ' + JSON.stringify(good.checks.filter((c) => !c.ok)));
  assert.equal(good.risks.length, 0);
  const v = sampleVariant();
  v.beats = v.beats.filter((b) => b.role !== 'cta');
  v.beats[0].line = 'Resultados garantizados al 100% para siempre';
  const bad = scoreAdVariant(v, brief);
  assert.ok(bad.score < good.score - 20);
  assert.ok(bad.risks.includes('garantizado') || bad.risks.includes('garantizados') || bad.risks.length >= 2);
  assert.ok(bad.checks.some((c) => !c.ok && /llamada a la acción/.test(c.label)));
});

test('variante → película vertical: 9:16, marcada como anuncio y prompts sin texto en pantalla', () => {
  const v = sampleVariant();
  const meta = { version: 1, brief, formato: v.formato, angulo: v.angulo, gancho: v.gancho, ganchoPantalla: v.ganchoPantalla, textos: [], copy: v.copy, hashtags: v.hashtags,
    score: scoreAdVariant(v, brief), borrador: { id: 'b-20261222000000-abcdef', variante: 0 }, creadoEn: '2026-12-22T00:00:00Z' } satisfies AdMeta;
  const spec = adVariantToSpec(v, brief, { filmId: 'film-anuncio-monseoweb-v7', title: 'MonseoWeb · prueba', serie: 'anuncios-monseoweb', extra: { anuncio: meta } });
  const { film } = buildShortFilmBundle(spec, '2026-12-22T00:00:00Z');
  assert.equal(film.aspectRatio, '9:16');
  assert.equal(frameFormatOf(film).width, 720);
  const shots = film.acts.flatMap((a) => a.sequences.flatMap((q) => q.scenes.flatMap((s) => s.shots)));
  assert.equal(shots.length, v.beats.length);
  assert.ok(shots.every((s) => /vertical 9:16/.test(s.visualPrompt) && /Sin subtítulos ni texto en pantalla/.test(s.visualPrompt)));
  assert.equal(shots[0].metadata.onCameraDialogue, true, 'el gancho de Ana se dice en cámara');
  assert.match(shots.find((s) => s.title === 'Solución')!.visualPrompt, /portátil plateado/, 'la toma de producto describe su aspecto');
  assert.equal(readAdMeta(film)?.brief.marca, 'MonseoWeb');
  assert.equal(readAdMeta({ metadata: { format: 'pelicula' } }), null);
});

test('formato de imagen: 16:9 por defecto y filtros con el tamaño correcto', () => {
  assert.equal(frameFormatOf({}).ratio, '16:9');
  assert.equal(frameFormatOf({ aspectRatio: '2.39:1' }).ratio, '16:9');
  assert.equal(fillFrameFilter(FRAME_FORMATS['9:16']), 'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280');
  assert.match(fitFrameFilter(FRAME_FORMATS['16:9']), /pad=1280:720/);
});

test('subtítulos de redes: bloques de pocas palabras, seguidos y con el mismo tiempo total', () => {
  const cues = parseSrt('1\n00:00:00,350 --> 00:00:03,500\n¿Tu negocio no aparece en Google\ncuando te buscan?\n\n2\n00:00:04,000 --> 00:00:05,000\nHola\n');
  assert.equal(cues.length, 2);
  const social = socialCaptions(cues);
  assert.ok(social.every((c) => c.text.split(' ').length <= 4));
  const first = social.filter((c) => c.end <= 3.5);
  assert.equal(first[0].start, 0.35);
  assert.equal(first[first.length - 1].end, 3.5);
  for (let i = 1; i < first.length; i++) assert.equal(first[i].start, first[i - 1].end);
});

test('acabado .ass: zonas seguras, gancho arriba, llamada a la acción al final y colores de marca', () => {
  assert.equal(assColor('#FFD400'), '&H0000D4FF');
  assert.equal(readableOn('#FFD400'), '#111111');
  assert.equal(readableOn('#1D4ED8'), '#FFFFFF');
  const ass = buildAdAss({ hookText: 'Nadie te {encuentra}', cta: 'Escríbenos por WhatsApp', brand: 'MonseoWeb', contact: '@monseoweb', colors: { primary: '#FFD400', secondary: '#111111' },
    captions: [{ start: 0.3, end: 2, text: 'Hola' }, { start: 9, end: 11, text: 'tapa la tarjeta' }], durationSeconds: 12 }, AD_CANVASES['9:16']);
  assert.match(ass, /PlayResX: 1080\nPlayResY: 1920/);
  assert.match(ass, /Dialogue: 2,0:00:00.00,0:00:02.80,Hook,,0,0,0,,\{\\fad\(120,200\)\}Nadie te encuentra/);
  assert.match(ass, /Dialogue: 1,0:00:09.00,0:00:09.00|Dialogue: 3,0:00:09.00,0:00:12.00,Cta/);
  assert.ok(!/0:00:11.00,Caption/.test(ass), 'los subtítulos se cortan al empezar la tarjeta final');
  assert.match(ass, /MonseoWeb · @monseoweb/);
});

test('paquete para CAPTIA: archivos, texto con hashtags y divulgación de IA', () => {
  const v = sampleVariant();
  const meta = { version: 1, brief, formato: v.formato, angulo: v.angulo, gancho: v.gancho, ganchoPantalla: v.ganchoPantalla, textos: [], copy: v.copy, hashtags: v.hashtags,
    score: scoreAdVariant(v, brief), borrador: { id: 'b-20261222000000-abcdef', variante: 0 }, creadoEn: '2026-12-22T00:00:00Z' } satisfies AdMeta;
  const pkg = buildAdPackage({ filmId: 'film-x-v7', title: 'X', meta, episode: 'x.mp4', durationSeconds: 29.94, canvases: [AD_CANVASES['9:16'], AD_CANVASES['1:1']], hasMusic: true, now: '2026-12-22T00:00:00Z' });
  assert.equal(pkg.schema, 'viralcine.anuncio/1');
  assert.deepEqual(pkg.archivos.map((a) => a.archivo), ['anuncio-9x16.mp4', 'anuncio-1x1.mp4']);
  assert.deepEqual(pkg.publicacion.hashtags, ['#webs', '#negocioslocales', '#whatsapp']);
  assert.match(pkg.publicacion.textoCompleto, /WhatsApp\.\n\n#webs/);
  assert.equal(pkg.divulgacionIA.contenidoGeneradoConIA, true);
  assert.equal(pkg.duracionSegundos, 29.9);
});

test('acabado real con FFmpeg: 9:16 y 1:1 con subtítulos, gancho y paquete', { timeout: 120000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'viralcine-anuncio-'));
  const previous = process.env.VIRALCINE_DATA_DIR;
  process.env.VIRALCINE_DATA_DIR = root;
  try {
    const { saveV7FilmBundle, v7FilmRoot } = await import('../lib/v7/storage/film-store');
    const { finishAd, latestAdFinish, adFinishFile } = await import('../lib/v7/ads/ad-finisher');
    const v = sampleVariant();
    const meta = { version: 1, brief: { ...brief } as AdBrief, formato: v.formato, angulo: v.angulo, gancho: v.gancho, ganchoPantalla: v.ganchoPantalla, textos: [], copy: v.copy, hashtags: v.hashtags,
      score: scoreAdVariant(v, brief), borrador: { id: 'b-20261222000000-abcdef', variante: 0 }, creadoEn: '2026-12-22T00:00:00Z' } satisfies AdMeta;
    const filmId = 'film-anuncio-prueba-v7';
    await saveV7FilmBundle(buildShortFilmBundle(adVariantToSpec(v, brief, { filmId, title: 'Prueba', serie: 'anuncios-prueba', extra: { anuncio: meta } })));
    await assert.rejects(finishAd(filmId), /no hay montaje/);
    const final = path.join(v7FilmRoot(filmId), 'final');
    await mkdir(final, { recursive: true });
    // Montaje de prueba: 6 s en vertical con tono, y su .srt como el que escribe el montaje real.
    await run('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=720x1280:rate=24:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', path.join(final, 'prueba-20261222000000.mp4')]);
    await writeFile(path.join(final, 'prueba-20261222000000.srt'), '1\n00:00:00,300 --> 00:00:02,500\n¿Tu negocio no aparece en Google?\n');
    const result = await finishAd(filmId, { canvases: ['9:16', '1:1'] });
    assert.ok(result.captions >= 2);
    assert.deepEqual(result.files.map((f) => f.name), ['anuncio-9x16.mp4', 'anuncio-1x1.mp4', 'paquete.json', 'publicacion.txt']);
    const out = (await adFinishFile(filmId, 'anuncio-9x16.mp4'))!;
    const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out]);
    assert.equal(stdout.trim(), '1080,1920');
    const square = (await adFinishFile(filmId, 'anuncio-1x1.mp4'))!;
    const sq = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', square]);
    assert.equal(sq.stdout.trim(), '1080,1080');
    const pkg = JSON.parse(await readFile((await adFinishFile(filmId, 'paquete.json'))!, 'utf8'));
    assert.equal(pkg.marca, 'MonseoWeb');
    assert.equal((await latestAdFinish(filmId))?.folder, result.folder);
    assert.equal(await adFinishFile(filmId, '../film.json'), null, 'solo se sirven los archivos conocidos');
  } finally {
    if (previous === undefined) delete process.env.VIRALCINE_DATA_DIR; else process.env.VIRALCINE_DATA_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});
