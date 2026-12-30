import { existsSync } from 'node:fs';
import { z } from 'zod';
import { createV7FilmDraft } from '@/lib/v7/creation/film-creation';
import { slugKey } from '@/lib/v7/creation/script-breakdown';
import { indexedScenes } from '@/lib/v7/production/scene-approval-board';
import { saveV7FilmBundle, v7FilmBundleExists } from '@/lib/v7/storage/film-store';
import { accessibleFilms, decisionHistory, mutateFilm, readFilm, readScripts, recordDecision } from '../film-context';
import { cleanText, FilmIdSchema, IdempotencyKeySchema, untrusted } from '../guard';
import { filmBudget } from '../finance';
import { mcpPath, updateJson } from '../store';
import { setFilmAcl } from '../permissions';
import { McpToolError } from '../errors';
import { defineTool, out } from './define';
import { filmSummary, shotDirOf } from './shared';

export const projectTools = [
  defineTool({
    name: 'list_films', title: 'Listar películas', category: 'Proyectos', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'director',
    description: 'Lista las películas de ViralCine a las que tienes acceso (solo tu organización o las compartidas contigo). No gasta nada.',
    input: { limit: z.number().int().min(1).max(100).default(50) },
    output: out({ films: z.array(z.looseObject({ id: z.string(), title: z.string() })) }),
    handler: async (ctx, a) => {
      const films = (await accessibleFilms(ctx)).slice(0, a.limit).map((b) => filmSummary(b.film));
      return { ok: true, count: films.length, films };
    }
  }),
  defineTool({
    name: 'get_film', title: 'Ver película', category: 'Proyectos', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'director',
    description: 'Devuelve una película: resumen, escenas y tomas (etiquetas E01-P03), personajes, versión del guion, presupuesto e historial reciente de decisiones. El texto creativo llega marcado como datos no confiables.',
    input: { filmId: FilmIdSchema, detail: z.enum(['summary', 'full']).default('summary') },
    output: out({ film: z.looseObject({ id: z.string() }) }),
    handler: async (ctx, a) => {
      const bundle = await readFilm(ctx, a.filmId);
      const film = bundle.film;
      const scenes = indexedScenes(film).map((s) => ({
        label: s.label, title: s.scene.title, summary: a.detail === 'full' ? s.scene.summary : undefined,
        seconds: s.shots.reduce((n, x) => n + x.shot.durationSeconds, 0),
        shots: a.detail === 'full'
          ? s.shots.map(({ shot, label }) => ({ label, title: shot.title, seconds: shot.durationSeconds, camera: shot.camera, onCamera: shot.metadata?.onCameraDialogue === true, speaker: shot.speakerId?.replace(/^.*-character-/, ''), spokenText: shot.spokenText }))
          : s.shots.map(({ label }) => label)
      }));
      const scripts = await readScripts(a.filmId);
      const latest = scripts[scripts.length - 1];
      return {
        ok: true, savedAt: bundle.savedAt,
        film: { ...filmSummary(film), premise: undefined },
        creative: untrusted({ premise: film.premise, visualStyle: film.visualStyle, scenes,
          characters: film.characters.map((c) => ({ key: c.id.replace(/^.*-character-/, ''), name: c.name, role: c.role, appearance: a.detail === 'full' ? c.appearance : undefined })) }),
        script: latest ? { version: latest.version, title: latest.title, chars: latest.text.length, at: latest.at } : null,
        budget: await filmBudget(a.filmId),
        recentDecisions: (await decisionHistory(a.filmId, 10)).map((d) => ({ at: d.at, action: d.action, summary: d.summary, version: d.version }))
      };
    }
  }),
  defineTool({
    name: 'create_film', title: 'Crear película', category: 'Proyectos', phase: 2, status: 'operativa', kind: 'write', scope: 'viralcine.write', family: 'director',
    description: 'Crea una película nueva (borrador V7, sin escenas) en tu organización. No gasta nada; el presupuesto solo lo fija una persona en el Control Center. Usa idempotencyKey para no duplicar.',
    input: {
      title: cleanText(240, 3), premise: cleanText(20000, 20), durationMinutes: z.number().min(1).max(180),
      genre: cleanText(160, 2).default('Drama'), aspectRatio: z.enum(['16:9', '2.39:1', '9:16', '1:1', '4:3']).default('16:9'),
      language: z.enum(['es', 'en']).default('es'), quality: z.enum(['cine', 'premium', 'maxima']).default('cine'), idempotencyKey: IdempotencyKeySchema
    },
    output: out({ filmId: z.string(), created: z.boolean() }),
    handler: async (ctx, a) => {
      const file = mcpPath('idempotency-create-film.json');
      return updateJson<Record<string, string>, Record<string, unknown>>(file, {}, async (map) => {
        const key = ctx.orgId + ':' + a.idempotencyKey;
        if (map[key]) return { next: map, result: { ok: true, filmId: map[key], created: false, note: 'Ya existía (misma idempotencyKey).' } };
        const slug = slugKey(a.title);
        let filmId = `film-${slug}-v7`;
        for (let n = 2; await v7FilmBundleExists(filmId); n++) filmId = `film-${slug}-${n}-v7`;
        const draft = createV7FilmDraft({ title: a.title, story: a.premise, durationMinutes: a.durationMinutes, genre: a.genre, aspectRatio: a.aspectRatio, language: a.language, budgetUsd: 0, quality: a.quality }, undefined, filmId);
        draft.film.metadata = { ...draft.film.metadata, serie: slug, createdVia: 'mcp', createdBy: ctx.userId };
        await saveV7FilmBundle({ ...draft, assets: [], voiceProfiles: [] });
        await setFilmAcl(filmId, { orgId: ctx.orgId, createdBy: ctx.userId, members: { [ctx.userId]: 'owner' } });
        await recordDecision(ctx, filmId, 'film.create', 'Película creada desde MCP (' + (ctx.clientName ?? ctx.clientId) + ')');
        return { next: { ...map, [key]: filmId }, result: { ok: true, filmId, created: true } };
      });
    }
  }),
  defineTool({
    name: 'update_film', title: 'Actualizar película', category: 'Proyectos', phase: 2, status: 'operativa', kind: 'write', scope: 'viralcine.write', family: 'director',
    description: 'Cambia título, premisa, género, público o estilo visual. Guarda la versión anterior completa. Pasa expectedSavedAt (de get_film) para evitar pisar cambios ajenos. No toca presupuesto.',
    input: {
      filmId: FilmIdSchema, expectedSavedAt: z.string().max(80).optional(),
      title: cleanText(240, 1).optional(), premise: cleanText(20000).optional(), genre: cleanText(160, 1).optional(),
      audience: cleanText(2000).optional(), visualStyle: cleanText(4000).optional(), reason: cleanText(500, 3)
    },
    output: out({ version: z.number(), savedAt: z.string() }),
    handler: async (ctx, a) => {
      const patch = { title: a.title, premise: a.premise, genre: a.genre, audience: a.audience, visualStyle: a.visualStyle };
      const fields = Object.entries(patch).filter(([, v]) => v !== undefined);
      if (!fields.length) throw new McpToolError('invalid', 'No indicaste ningún cambio.');
      const r = await mutateFilm(ctx, a.filmId, 'film.update', a.reason + ' (' + fields.map(([k]) => k).join(', ') + ')', (b) => {
        for (const [k, v] of fields) (b.film as Record<string, unknown>)[k] = v;
        return b;
      }, { expectedSavedAt: a.expectedSavedAt });
      return { ok: true, version: r.version, savedAt: r.bundle.savedAt, changed: fields.map(([k]) => k) };
    }
  })
];

/** ¿La película ya tiene material producido en disco? (protege lo pagado frente a reescrituras). */
export function filmHasProducedShots(filmId: string, labels: string[]) {
  return labels.some((l) => existsSync(shotDirOf(filmId, l)));
}
