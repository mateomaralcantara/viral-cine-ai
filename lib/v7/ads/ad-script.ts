/**
 * GUIONES DE ANUNCIO CON IA: de la ficha del producto salen varias variantes (formatos y ganchos distintos).
 * El modelo propone; estas funciones normalizan con las mismas reglas del estudio
 * (tomas de 4, 6 u 8 s, la frase siempre cabe en su toma, sin texto dentro del video)
 * y convierten la variante elegida en una película vertical lista para producir.
 */
import type { GoogleGenAI } from '@google/genai';
import type { ShortFilmBeat, ShortFilmSpec } from '@/lib/v7/presets/short-film-builder';
import { BREAKDOWN_MODELS, onCameraSeconds, slugKey, snap, splitToFit, voiceOverSeconds, type Sec } from '@/lib/v7/creation/script-breakdown';
import { AD_PLATFORMS, type AdBrief } from './ad-brief';
import { AD_BEAT_ROLES, AD_FORMATS, AD_FORMAT_KEYS, HOOK_PATTERNS, type AdBeatRole, type AdFormatKey } from './ad-formats';

export const AD_SCRIPT_SCHEMA = {
  type: 'object',
  properties: {
    variantes: { type: 'array', items: { type: 'object', properties: {
      formato: { type: 'string', enum: [...AD_FORMAT_KEYS] },
      angulo: { type: 'string' },
      gancho: { type: 'string' },
      ganchoPantalla: { type: 'string' },
      estilo: { type: 'string' },
      lugar: { type: 'string' },
      vestuario: { type: 'string' },
      musicaPrompt: { type: 'string' },
      personajes: { type: 'array', items: { type: 'object', properties: {
        clave: { type: 'string' }, nombre: { type: 'string' }, edad: { type: 'number' }, rol: { type: 'string' },
        apariencia: { type: 'string' }, voz: { type: 'string' }, tieneImagen: { type: 'boolean' }
      }, required: ['clave', 'nombre', 'edad', 'rol', 'apariencia', 'voz', 'tieneImagen'] } },
      tomas: { type: 'array', items: { type: 'object', properties: {
        rol: { type: 'string', enum: [...AD_BEAT_ROLES] },
        tipo: { type: 'string', enum: ['dialogo', 'voz', 'imagen'] },
        personaje: { type: 'string' }, frase: { type: 'string' }, textoPantalla: { type: 'string' },
        camara: { type: 'string' }, descripcion: { type: 'string' }, segundos: { type: 'number' },
        muestraProducto: { type: 'boolean' }
      }, required: ['rol', 'tipo', 'personaje', 'frase', 'textoPantalla', 'camara', 'descripcion', 'segundos', 'muestraProducto'] } },
      copy: { type: 'string' },
      hashtags: { type: 'array', items: { type: 'string' } }
    }, required: ['formato', 'angulo', 'gancho', 'ganchoPantalla', 'estilo', 'lugar', 'vestuario', 'musicaPrompt', 'personajes', 'tomas', 'copy', 'hashtags'] } }
  },
  required: ['variantes']
} as const;

export function buildAdScriptPrompt(brief: AdBrief) {
  const platform = AD_PLATFORMS[brief.plataforma];
  const formats = brief.formatos.map((k) => `- ${k} («${AD_FORMATS[k].label}»): tomas ${AD_FORMATS[k].structure.join(' → ')}. ${AD_FORMATS[k].rules}`).join('\n');
  const lang = brief.idioma === 'en' ? 'inglés' : 'español';
  return [
    `Eres director creativo de anuncios virales para ${platform.label}. Escribe ${brief.variantes} variante(s) DISTINTAS de un anuncio vertical 9:16 de unos ${brief.duracion} segundos.`,
    '',
    'FICHA DEL PRODUCTO (usa SOLO estos datos; no inventes cifras, premios, testimonios ni garantías):',
    `- Marca: ${brief.marca}`,
    `- Producto o servicio: ${brief.producto}`,
    `- Descripción: ${brief.descripcion}`,
    brief.aspectoProducto ? `- Cómo se ve el producto: ${brief.aspectoProducto}` : '',
    `- Público: ${brief.publico}`,
    brief.dolor ? `- Dolor o problema del cliente: ${brief.dolor}` : '',
    `- Beneficio principal: ${brief.beneficio}`,
    brief.oferta ? `- Oferta: ${brief.oferta}` : '',
    brief.prueba ? `- Pruebas reales: ${brief.prueba}` : '- Pruebas reales: ninguna (no uses cifras ni testimonios inventados).',
    `- Llamada a la acción: ${brief.cta}${brief.contacto ? ` (${brief.contacto})` : ''}`,
    brief.tono ? `- Tono: ${brief.tono}` : '',
    brief.prohibido ? `- PROHIBIDO decir: ${brief.prohibido}` : '',
    '',
    'FORMATOS PERMITIDOS (reparte las variantes entre ellos):',
    formats,
    '',
    'PATRONES DE GANCHO (inspírate, no copies; cada variante con un gancho y un ángulo diferentes):',
    ...HOOK_PATTERNS.map((h) => '- ' + h),
    '',
    'REGLAS:',
    '- La PRIMERA toma (rol «gancho») dura 4 s y engancha en los primeros 2 segundos: imagen llamativa + frase corta.',
    `- ganchoPantalla: texto corto que irá en pantalla durante el gancho (máximo 7 palabras, en ${lang}).`,
    '- El producto se ve (muestraProducto=true) en alguna toma antes del segundo 8.',
    '- La ÚLTIMA toma tiene rol «cta» y dice la llamada a la acción con la marca.',
    `- La suma de «segundos» queda entre ${brief.duracion - 3} y ${brief.duracion + 3}. Tomas de 4, 6 u 8 segundos.`,
    '- tipo «dialogo»: la persona lo dice EN CÁMARA mirando al espectador. tipo «voz»: voz en off. tipo «imagen»: sin voz (frase vacía).',
    '- Frases cortas y naturales (unas 14 letras por segundo de toma). Nada de jerga publicitaria.',
    `- frase y textoPantalla en ${lang}. textoPantalla: refuerzo de 2 a 6 palabras por toma (puede ir vacío).`,
    '- descripcion: solo lo VISIBLE, en una frase, nombrando a los personajes por su nombre. Encuadre vertical: sujeto centrado, primeros planos y planos medios.',
    '- NUNCA texto, letras, logotipos ni carteles dentro de la imagen (el texto se añade después en el acabado).',
    '- Personajes FICTICIOS (nunca famosos ni personas reales). clave corta en minúsculas sin acentos; apariencia física concreta y fija. Incluye un «narrador» con tieneImagen=false aunque no hable.',
    '- Un solo lugar (lugar) y un solo vestuario por variante, para que todo el anuncio sea coherente.',
    '- musicaPrompt: en inglés, instrumental, con ritmo para redes, sin voces.',
    `- copy: texto de la publicación (1-3 frases con la llamada a la acción). hashtags: ${platform.hashtags} hashtags relevantes sin «#».`,
    '- Nada de promesas absolutas («garantizado», «100 %», «cura», «para siempre»).'
  ].filter((l) => l !== '').join('\n');
}

type RawBeat = { rol?: string; tipo?: string; personaje?: string; frase?: string; textoPantalla?: string; camara?: string; descripcion?: string; segundos?: number; muestraProducto?: boolean };
type RawVariant = {
  formato?: string; angulo?: string; gancho?: string; ganchoPantalla?: string; estilo?: string; lugar?: string; vestuario?: string; musicaPrompt?: string;
  personajes?: Array<{ clave?: string; nombre?: string; edad?: number; rol?: string; apariencia?: string; voz?: string; tieneImagen?: boolean }>;
  tomas?: RawBeat[]; copy?: string; hashtags?: string[];
};

export type AdCharacter = { key: string; name: string; age: number; role: string; appearance: string; voice: string; image: boolean };
export type AdBeat = {
  role: AdBeatRole; type: 'dialogo' | 'voz' | 'imagen'; speaker: string; line: string; screenText: string;
  camera: string; description: string; seconds: Sec; showsProduct: boolean;
};
export type AdVariant = {
  index: number; formato: AdFormatKey; angulo: string; gancho: string; ganchoPantalla: string;
  estilo: string; lugar: string; vestuario: string; musicPrompt: string;
  characters: AdCharacter[]; beats: AdBeat[]; copy: string; hashtags: string[]; totalSeconds: number;
};

const clean = (s: unknown, max = 400) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const words = (s: string) => s.split(/\s+/).filter(Boolean);

/** Convierte la respuesta del modelo en variantes válidas (descarta las que no tienen tomas). */
export function normalizeAdScripts(raw: unknown): AdVariant[] {
  const r = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { variantes?: RawVariant[] };
  const out: AdVariant[] = [];
  for (const v of r.variantes ?? []) {
    const variant = normalizeVariant(v, out.length);
    if (variant) out.push(variant);
  }
  if (!out.length) throw new Error('La IA no devolvió ningún guion utilizable. Revisa la ficha y prueba de nuevo.');
  return out;
}

function normalizeVariant(v: RawVariant, index: number): AdVariant | null {
  const chars = new Map<string, AdCharacter>();
  for (const p of v.personajes ?? []) {
    const key = slugKey(p.clave || p.nombre || '');
    if (chars.has(key)) continue;
    const image = p.tieneImagen !== false;
    chars.set(key, { key, name: clean(p.nombre, 60) || key, age: Math.max(1, Math.min(99, Math.round(Number(p.edad) || 30))), role: clean(p.rol, 80) || 'Personaje',
      appearance: image ? clean(p.apariencia) || 'aspecto natural y cercano' : 'Voz en off, sin imagen', voice: clean(p.voz, 160) || 'Voz natural y cercana.', image });
  }
  if (!chars.has('narrador')) chars.set('narrador', { key: 'narrador', name: 'Narrador', age: 35, role: 'Voz del anuncio', appearance: 'Voz en off, sin imagen', voice: 'Voz cercana y enérgica.', image: false });

  const beats: AdBeat[] = [];
  for (const t of v.tomas ?? []) {
    const role = (AD_BEAT_ROLES as readonly string[]).includes(String(t.rol)) ? t.rol as AdBeatRole : 'demo';
    const who = slugKey(t.personaje || '');
    const speaker = chars.get(who);
    const line = clean(t.frase, 300);
    const base = { role, screenText: words(clean(t.textoPantalla, 80)).slice(0, 7).join(' '), camera: clean(t.camara, 120).replace(/\.$/, '') || 'Plano medio',
      description: clean(t.descripcion).replace(/\.$/, ''), showsProduct: t.muestraProducto === true };
    if (t.tipo === 'dialogo' && line && speaker?.image) {
      splitToFit(line, (x) => onCameraSeconds(x) !== null).forEach((part, i) =>
        beats.push({ ...base, screenText: i ? '' : base.screenText, type: 'dialogo', speaker: who, line: part, seconds: onCameraSeconds(part) ?? 8 }));
    } else if (line && (t.tipo === 'voz' || t.tipo === 'dialogo')) {
      const voice = speaker ? who : 'narrador';
      splitToFit(line, (x) => voiceOverSeconds(x) !== null).forEach((part, i) =>
        beats.push({ ...base, screenText: i ? '' : base.screenText, type: 'voz', speaker: voice, line: part, seconds: voiceOverSeconds(part) ?? 8 }));
    } else {
      beats.push({ ...base, type: 'imagen', speaker: 'narrador', line: '', seconds: snap(Number(t.segundos) || 4) });
    }
  }
  if (!beats.length) return null;
  const formato = (AD_FORMAT_KEYS as readonly string[]).includes(String(v.formato)) ? v.formato as AdFormatKey : 'problema-solucion';
  const hashtags = [...new Set((v.hashtags ?? []).map((h) => String(h).replace(/^#+/, '').replace(/\s+/g, '').trim()).filter(Boolean))].slice(0, 8);
  return {
    index, formato, angulo: clean(v.angulo, 200) || AD_FORMATS[formato].label,
    gancho: clean(v.gancho, 200) || beats[0].line,
    ganchoPantalla: words(clean(v.ganchoPantalla, 80)).slice(0, 8).join(' '),
    estilo: clean(v.estilo, 200) || 'Video para redes fotorrealista, luz natural y nítida',
    lugar: clean(v.lugar, 200) || 'un lugar cotidiano y luminoso', vestuario: clean(v.vestuario, 200),
    musicPrompt: clean(v.musicaPrompt, 300) || 'Upbeat modern instrumental for a short social media ad, no vocals',
    characters: [...chars.values()], beats, copy: clean(v.copy, 600), hashtags,
    totalSeconds: beats.reduce((n, b) => n + b.seconds, 0)
  };
}

const LIMPIO = 'Sin subtítulos ni texto en pantalla, sin logotipos.';

/** Película vertical (un acto, una escena) a partir de la variante elegida. */
export function adVariantToSpec(variant: AdVariant, brief: AdBrief, meta: { filmId: string; title: string; serie: string; extra?: Record<string, unknown> }): ShortFilmSpec {
  const style = `${variant.estilo.replace(/\.$/, '')}, video vertical 9:16 para redes, sujeto centrado, primeros planos.`;
  const product = brief.aspectoProducto ? ` El producto (${brief.producto}): ${brief.aspectoProducto.replace(/\.$/, '')}.` : ` Se ve claramente ${brief.producto}.`;
  const visible = (txt: string) => variant.characters.filter((c) => {
    const first = plain(c.name.split(/\s+/)[0]).replace(/[^a-z0-9]/g, '');
    return c.image && first.length > 1 && new RegExp('\\b' + first + '\\b').test(plain(txt));
  });
  const cast = new Set<string>();
  const beats: ShortFilmBeat[] = variant.beats.map((b, i) => {
    const speaker = variant.characters.find((c) => c.key === b.speaker);
    const shown = visible(b.description + ' ' + (b.type === 'dialogo' && speaker ? speaker.name : ''));
    for (const c of shown) cast.add(c.key);
    if (speaker) cast.add(speaker.key);
    const looks = shown.map((c) => `${c.name}: ${c.appearance}.`).join(' ');
    const wardrobe = shown.length && variant.vestuario ? ` Vestuario: ${variant.vestuario.replace(/\.$/, '')}.` : '';
    const base = `En ${variant.lugar}, ${b.description}. ${looks}${wardrobe}${b.showsProduct ? product : ''}`.replace(/\s+/g, ' ').trim();
    const title = `${ROLE_TITLE[b.role]}${variant.beats.slice(0, i).some((x) => x.role === b.role) ? ' ' + (variant.beats.slice(0, i).filter((x) => x.role === b.role).length + 1) : ''}`;
    if (b.type === 'dialogo' && speaker) {
      return { title, camera: b.camera, onCamera: true, seconds: b.seconds, voice: speaker.key, line: b.line,
        prompt: `${b.camera}. ${base} ${speaker.name} mira a cámara y dice en ${brief.idioma === 'en' ? 'inglés' : 'español'}, con ${speaker.voice.replace(/\.$/, '').toLowerCase()}: «${b.line}». ${style} ${LIMPIO}` };
    }
    return { title, camera: b.camera, seconds: b.seconds, voice: b.type === 'voz' ? b.speaker : 'narrador', line: b.line,
      prompt: `${b.camera}. ${base} Bocas cerradas. ${style} ${LIMPIO}` };
  });
  cast.add('narrador');
  return {
    id: meta.filmId, title: meta.title, premise: `${variant.angulo}. ${brief.producto} — ${brief.beneficio}`.slice(0, 600),
    genre: 'Anuncio · ' + AD_FORMATS[variant.formato].label, audience: brief.publico, visualStyle: style, aspectRatio: '9:16',
    continuityNotes: ['Misma cara de cada personaje en todas las tomas (ficha oficial)', 'Mismo producto con el mismo aspecto en todas las tomas', 'Sin texto en pantalla dentro del video'],
    metadata: { serie: meta.serie, format: 'anuncio', creationMode: 'anuncio-ia', qualityPreset: 'cine', puertaDeCalidad: true, continuidadObligatoria: true, ...(meta.extra ?? {}) },
    characters: variant.characters.filter((c) => cast.has(c.key)).map((c) => ({ key: c.key, name: c.name, age: c.age, role: c.role, appearance: c.appearance, voice: c.voice })),
    scenes: [{ title: brief.producto.slice(0, 80), summary: variant.angulo, location: variant.lugar, wardrobe: variant.vestuario, cast: [...cast], beats,
      music: 'Música original con ritmo para redes', musicPrompt: variant.musicPrompt }]
  };
}

const ROLE_TITLE: Record<AdBeatRole, string> = { gancho: 'Gancho', problema: 'Problema', solucion: 'Solución', demo: 'Demostración', prueba: 'Prueba', oferta: 'Oferta', cta: 'Llamada a la acción' };
const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Pide los guiones al modelo (unos céntimos). Prueba el siguiente modelo si uno no existe en la cuenta. */
export async function requestAdScripts(ai: GoogleGenAI, brief: AdBrief) {
  let lastError = '';
  for (const model of BREAKDOWN_MODELS) {
    try {
      const res = await ai.models.generateContent({
        model, contents: [{ role: 'user', parts: [{ text: buildAdScriptPrompt(brief) }] }],
        config: { temperature: 0.85, maxOutputTokens: 30000, responseMimeType: 'application/json', responseJsonSchema: AD_SCRIPT_SCHEMA }
      });
      return { raw: res.text ?? '', model };
    } catch (e) {
      lastError = String((e as Error)?.message ?? e);
      if (!/404|NOT_FOUND|not found|is not supported/i.test(lastError)) break;
    }
  }
  throw new Error('No se pudieron escribir los guiones: ' + lastError.replace(/\s+/g, ' ').slice(0, 220));
}
