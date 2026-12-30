import { z } from 'zod';
import { resolveV7ShotVideo } from '@/lib/v7/production/shot-video-source';
import { indexedScenes } from '@/lib/v7/production/scene-approval-board';
import { readFilm, requireFilmAccess } from '../film-context';
import { FilmIdSchema, IdempotencyKeySchema, SceneLabelSchema } from '../guard';
import { createJob } from '../jobs';
import { pendingCapability } from '../errors';
import { signMediaUrl } from '../signed-url';
import { defineTool, out } from './define';
import { finalCuts, sceneOf, shotFlags } from './shared';

export const editingTools = [
  defineTool({
    name: 'assemble_scene', title: 'Montar escena', category: 'Edición', phase: 3, status: 'operativa', kind: 'job', scope: 'viralcine.jobs', family: 'editing',
    description: 'Monta el avance de una escena con las tomas fijadas, sus voces y su música (ffmpeg local, gratis). Crea un trabajo y devuelve jobId; consulta con get_job_status.',
    input: { filmId: FilmIdSchema, scene: SceneLabelSchema, idempotencyKey: IdempotencyKeySchema },
    output: out({ jobId: z.string(), state: z.string() }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'write');
      const { film } = await readFilm(ctx, a.filmId);
      sceneOf(film, a.scene);
      const { job, reused } = await createJob(ctx, { idempotencyKey: a.idempotencyKey, filmId: a.filmId, kind: 'harness:montar', target: a.scene });
      return { ok: true, jobId: job.id, state: job.state, reused, cost: 0 };
    }
  }),
  defineTool({
    name: 'build_timeline', title: 'Construir línea de tiempo', category: 'Edición', phase: 5, status: 'parcial',
    gap: 'Calcula la línea de tiempo real (orden, duraciones, video elegido por toma). No existe aún un Timeline Engine editable persistido (las tablas timelines de Supabase no están conectadas).',
    kind: 'read', scope: 'viralcine.read', family: 'editing',
    description: 'Línea de tiempo de la película o de una escena: orden cronológico, inicio y duración de cada toma, qué video usa el montaje y si entra (solo las fijadas entran). Gratis.',
    input: { filmId: FilmIdSchema, scene: SceneLabelSchema.optional() },
    output: out({ clips: z.array(z.looseObject({ label: z.string() })), totalSeconds: z.number() }),
    handler: async (ctx, a) => {
      const { film } = await readFilm(ctx, a.filmId);
      const scenes = indexedScenes(film).filter((s) => !a.scene || s.label === a.scene);
      let t = 0;
      const clips = [];
      for (const sc of scenes) for (const { shot, label } of sc.shots) {
        const f = await shotFlags(a.filmId, label);
        const video = await resolveV7ShotVideo(a.filmId, label).catch(() => null);
        const included = f.locked && !f.removed;
        clips.push({ label, scene: sc.label, start: Math.round(t * 100) / 100, seconds: shot.durationSeconds, included, source: video?.filename ?? null, reason: f.removed ? 'quitada' : !f.locked ? 'sin fijar' : 'fijada' });
        if (included) t += shot.durationSeconds;
      }
      return { ok: true, clips, totalSeconds: Math.round(t * 100) / 100, includedClips: clips.filter((c) => c.included).length, persisted: false };
    }
  }),
  defineTool({
    name: 'mix_audio', title: 'Mezclar audio', category: 'Edición', phase: 5, status: 'pendiente',
    gap: 'La mezcla (voces, música, ambiente) ocurre dentro del montaje (assemble_scene / film-voice-mix) y no se puede invocar por separado todavía.',
    kind: 'job', scope: 'viralcine.jobs', family: 'editing',
    description: 'PENDIENTE. Mezcla independiente de audio. Hoy la mezcla se hace al montar la escena: usa assemble_scene.',
    input: { filmId: FilmIdSchema, scene: SceneLabelSchema, idempotencyKey: IdempotencyKeySchema },
    output: out({ jobId: z.string() }),
    handler: async () => { throw pendingCapability('mix_audio', 'La mezcla está integrada en assemble_scene; no hay ejecutor separado.', 5); }
  }),
  defineTool({
    name: 'export_film', title: 'Exportar película', category: 'Edición', phase: 5, status: 'operativa', kind: 'job', scope: 'viralcine.jobs', family: 'editing',
    description: 'Monta el episodio completo (todas las escenas en verde) con ffmpeg local, gratis, como trabajo con jobId. Con mode=list solo lista los montajes existentes y, si el estudio tiene clave de firma, da URLs firmadas de 10 minutos.',
    input: { filmId: FilmIdSchema, mode: z.enum(['build', 'list']).default('list'), idempotencyKey: IdempotencyKeySchema.optional() },
    output: out({ cuts: z.array(z.looseObject({ file: z.string() })) }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, a.mode === 'build' ? 'write' : 'read');
      const cuts = (await finalCuts(a.filmId)).slice(0, 20).map((c) => ({ ...c, signed: signMediaUrl(ctx.baseUrl, a.filmId, c.file) }));
      if (a.mode === 'list') return { ok: true, cuts };
      if (!a.idempotencyKey) return { ok: false, cuts, error: 'mode=build necesita idempotencyKey.' };
      const { job, reused } = await createJob(ctx, { idempotencyKey: a.idempotencyKey, filmId: a.filmId, kind: 'harness:montar-episodio', target: 'EPISODIO' });
      return { ok: true, cuts, jobId: job.id, state: job.state, reused, cost: 0 };
    }
  })
];
