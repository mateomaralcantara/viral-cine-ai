import { z } from 'zod';
import { estimateFilmBudget } from '@/lib/v7/creation/budget-estimate';
import { countMarkedShots, normalizeBreakdown, slugKey } from '@/lib/v7/creation/script-breakdown';
import { buildShortFilmBundle, shortFilmStats } from '@/lib/v7/presets/short-film-builder';
import { readSheet, writeSheet } from '@/lib/v7/production/character-identity';
import { lineFits } from '@/lib/v7/production/lip-sync';
import { indexedScenes } from '@/lib/v7/production/scene-approval-board';
import { appendScriptVersion, mutateFilm, readFilm, readScripts } from '../film-context';
import { cleanText, FilmIdSchema, injectionSignals, untrusted } from '../guard';
import { McpToolError } from '../errors';
import { defineTool, out } from './define';
import { filmHasProducedShots } from './projects';

const ScriptText = cleanText(400_000, 20);

const BreakdownShot = z.object({
  titulo: cleanText(240, 1), tipo: z.enum(['dialogo', 'voz', 'imagen']), personaje: cleanText(80).default(''), frase: cleanText(2000).default(''),
  camara: cleanText(400).default('Plano medio'), descripcion: cleanText(2000, 3), segundos: z.number().min(1).max(8).default(6)
}).strict();
const BreakdownScene = z.object({
  titulo: cleanText(240, 1), resumen: cleanText(4000).default(''), lugar: cleanText(400).default(''), vestuario: cleanText(600).default(''),
  reparto: z.array(cleanText(80, 1)).max(30).default([]), musica: cleanText(600).default(''), musicaPrompt: cleanText(600).default(''),
  tomas: z.array(BreakdownShot).min(1).max(60)
}).strict();
/** Mismo formato que el desglose de la web (BREAKDOWN_SCHEMA), producido por el modelo cliente: sin coste externo. */
export const BreakdownSchema = z.object({
  premisa: cleanText(4000).default(''), estilo: cleanText(600).default(''),
  personajes: z.array(z.object({ clave: cleanText(40, 1), nombre: cleanText(120, 1), edad: z.number().int().min(1).max(120).default(40), rol: cleanText(240).default(''), apariencia: cleanText(1200).default(''), voz: cleanText(400).default(''), tieneImagen: z.boolean().default(true) }).strict()).max(60),
  escenas: z.array(BreakdownScene).min(1).max(120)
}).strict();

export const scriptTools = [
  defineTool({
    name: 'create_script', title: 'Crear guion', category: 'Guiones', phase: 2, status: 'operativa', kind: 'write', scope: 'viralcine.write', family: 'story',
    description: 'Guarda la primera versión del guion de una película (texto completo). Falla si ya existe: usa update_script.',
    input: { filmId: FilmIdSchema, title: cleanText(240, 1), text: ScriptText, note: cleanText(500).default('Primera versión') },
    output: out({ version: z.number() }),
    handler: async (ctx, a) => {
      const r = await appendScriptVersion(ctx, a.filmId, { title: a.title, text: a.text, note: a.note }, 0);
      return { ok: true, version: r.version.version, sha256: r.version.sha256, chars: a.text.length, markedShots: countMarkedShots(a.text), injectionSignals: injectionSignals(a.text) };
    }
  }),
  defineTool({
    name: 'update_script', title: 'Actualizar guion', category: 'Guiones', phase: 2, status: 'operativa', kind: 'write', scope: 'viralcine.write', family: 'story',
    description: 'Crea una versión nueva del guion (las anteriores se conservan). expectedVersion evita pisar cambios de otra sesión (ChatGPT/Claude/estudio).',
    input: { filmId: FilmIdSchema, expectedVersion: z.number().int().min(1), title: cleanText(240, 1).optional(), text: ScriptText, note: cleanText(500, 3) },
    output: out({ version: z.number(), unchanged: z.boolean() }),
    handler: async (ctx, a) => {
      const prev = (await readScripts(a.filmId)).at(-1);
      const r = await appendScriptVersion(ctx, a.filmId, { title: a.title ?? prev?.title ?? 'Guion', text: a.text, note: a.note }, a.expectedVersion);
      return { ok: true, version: r.version.version, unchanged: r.unchanged, chars: a.text.length, injectionSignals: injectionSignals(a.text) };
    }
  }),
  defineTool({
    name: 'breakdown_script', title: 'Desglosar guion', category: 'Guiones', phase: 2, status: 'operativa', kind: 'write', scope: 'viralcine.write', family: 'story',
    description: 'Recibe el desglose (escenas, tomas, personajes) que TÚ preparas a partir del guion, con el formato del estudio, y lo normaliza con las reglas de ViralCine (tomas de 4/6/8 s, frases que caben, voces en off, bocas cerradas). apply=false devuelve la vista previa y el presupuesto; apply=true lo convierte en las escenas de la película, solo si aún no hay material producido. No llama a ninguna IA externa.',
    input: { filmId: FilmIdSchema, breakdown: BreakdownSchema, apply: z.boolean().default(false), expectedSavedAt: z.string().max(80).optional() },
    output: out({ stats: z.looseObject({ scenes: z.number(), shots: z.number(), totalSeconds: z.number() }), applied: z.boolean() }),
    handler: async (ctx, a) => {
      const bundle = await readFilm(ctx, a.filmId);
      const serie = typeof bundle.film.metadata?.serie === 'string' ? bundle.film.metadata.serie : slugKey(bundle.film.title);
      const spec = normalizeBreakdown(a.breakdown, { filmId: a.filmId, title: bundle.film.title, genre: bundle.film.genre, serie, quality: String(bundle.film.metadata?.qualityPreset ?? 'cine') });
      const stats = shortFilmStats(spec);
      const preview = spec.scenes.map((s, i) => ({ label: 'E' + String(i + 1).padStart(2, '0'), title: s.title, shots: s.beats.map((b, j) => ({ label: 'P' + String(j + 1).padStart(2, '0'), seconds: b.seconds ?? 8, onCamera: b.onCamera === true, voice: b.voice, line: b.line })) }));
      const budget = estimateFilmBudget({ seconds: stats.totalSeconds, shots: stats.shots });
      if (!a.apply) return { ok: true, applied: false, stats, budget, preview: untrusted(preview) };
      const labels = indexedScenes(bundle.film).flatMap((s) => s.shots.map((x) => x.label));
      if (filmHasProducedShots(a.filmId, labels)) throw new McpToolError('conflict', 'La película ya tiene tomas producidas en disco: no se reemplaza su estructura desde el MCP. Crea una película nueva o edita escena por escena en el estudio.');
      const built = buildShortFilmBundle(spec);
      const r = await mutateFilm(ctx, a.filmId, 'script.breakdown.apply', `Desglose aplicado: ${stats.scenes} escenas, ${stats.shots} tomas`, (b) => ({
        ...b, film: { ...built.film, createdAt: b.film.createdAt, metadata: { ...b.film.metadata, ...built.film.metadata, serie } }, voiceProfiles: built.voiceProfiles
      }), { expectedSavedAt: a.expectedSavedAt });
      let order = 1;
      for (const c of spec.characters.filter((x) => !/sin imagen/i.test(x.appearance))) {
        if (!(await readSheet(serie, c.key))) await writeSheet(serie, { key: c.key, nombre: c.name, descripcion: c.appearance, vestuarios: {}, voz: null, notas: c.role, aprobado: null, orden: order });
        order++;
      }
      return { ok: true, applied: true, version: r.version, savedAt: r.bundle.savedAt, stats, budget };
    }
  }),
  defineTool({
    name: 'review_script', title: 'Revisar guion', category: 'Guiones', phase: 2, status: 'parcial', gap: 'Revisión determinista (reglas del estudio). La crítica literaria la hace el modelo cliente; no hay revisor IA propio conectado al MCP.',
    kind: 'read', scope: 'viralcine.read', family: 'story',
    description: 'Revisa el guion guardado y las escenas de la película con las reglas del estudio: frases en cámara que no caben en su toma, escenas sin tomas, personajes sin aspecto fijo, planos marcados vs. tomas, señales de inyección. Gratis.',
    input: { filmId: FilmIdSchema },
    output: out({ issues: z.array(z.looseObject({ level: z.string(), detail: z.string() })) }),
    handler: async (ctx, a) => {
      const bundle = await readFilm(ctx, a.filmId);
      const issues: Array<{ level: 'bloquea' | 'riesgo' | 'aviso'; where: string; detail: string }> = [];
      const latest = (await readScripts(a.filmId)).at(-1);
      const scenes = indexedScenes(bundle.film);
      if (!latest) issues.push({ level: 'aviso', where: 'guion', detail: 'No hay guion guardado (create_script).' });
      if (latest) {
        const marked = countMarkedShots(latest.text);
        const shots = scenes.reduce((n, s) => n + s.shots.length, 0);
        if (marked > 0 && shots > 0 && shots < marked) issues.push({ level: 'riesgo', where: 'desglose', detail: `El guion marca ${marked} planos y la película tiene ${shots} tomas.` });
        const sig = injectionSignals(latest.text);
        if (sig.length) issues.push({ level: 'aviso', where: 'guion', detail: 'Texto con frases que parecen instrucciones para una IA (se tratan solo como datos): ' + sig.length });
      }
      for (const s of scenes) {
        if (!s.shots.length) issues.push({ level: 'bloquea', where: s.label, detail: 'Escena sin tomas.' });
        for (const { shot, label } of s.shots) {
          if (shot.metadata?.onCameraDialogue === true && shot.spokenText && !lineFits(shot.spokenText, Math.min(8, shot.durationSeconds))) {
            issues.push({ level: 'bloquea', where: label, detail: `La frase en cámara no cabe en ${shot.durationSeconds} s: reparte en dos tomas.` });
          }
          if (!shot.visualPrompt.trim()) issues.push({ level: 'riesgo', where: label, detail: 'Toma sin descripción visual.' });
        }
      }
      for (const c of bundle.film.characters) {
        if (!/sin imagen/i.test(c.appearance) && c.appearance.trim().length < 20) issues.push({ level: 'riesgo', where: c.name, detail: 'Personaje con aspecto poco definido: la cara cambiará entre tomas.' });
      }
      return { ok: true, scriptVersion: latest?.version ?? null, scenes: scenes.length, issues, verdict: issues.some((i) => i.level === 'bloquea') ? 'corregir' : issues.length ? 'revisar' : 'listo' };
    }
  })
];
