import { z } from 'zod';
import { latestPromptRevision } from '@/lib/v7/production/scene-veo-engine';
import { isLocked } from '@/lib/v7/production/shot-lock';
import { readFilm, requireFilmAccess } from '../film-context';
import { FilmIdSchema, IdempotencyKeySchema, SceneLabelSchema, ShotLabelSchema } from '../guard';
import { authorizePaidCall } from '../finance';
import { createJob } from '../jobs';
import { McpToolError, pendingCapability } from '../errors';
import { defineTool, out } from './define';
import { shotDirOf, shotOf } from './shared';

const paidInput = { filmId: FilmIdSchema, approvalId: z.string().regex(/^spa_[0-9a-f-]{36}$/, 'approvalId inválido.'), idempotencyKey: IdempotencyKeySchema };
const jobOut = out({ jobId: z.string(), state: z.string(), reused: z.boolean() });

export const productionTools = [
  defineTool({
    name: 'generate_video', title: 'Generar video de toma', category: 'Producción', phase: 4, status: 'parcial',
    gap: 'Cableado al motor real (scene-veo-engine.submitSceneShot) con autorización humana, presupuesto y libro. Sin ejecución real verificada todavía: requiere una autorización de gasto aprobada. La descarga del video la hace la cola del estudio (npm run cola).',
    kind: 'paid', scope: 'viralcine.generate', family: 'production',
    description: 'PAGADO. Envía una toma a Veo. Requiere approvalId de una autorización APROBADA POR UNA PERSONA en el MCP Control Center (pídela con request_spend_approval), presupuesto disponible y el pago desbloqueado. Devuelve un jobId al instante; consulta con get_job_status. Nunca reintenta un cobro incierto.',
    input: { ...paidInput, shot: ShotLabelSchema, redo: z.boolean().default(false) },
    output: jobOut,
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'write');
      const { film } = await readFilm(ctx, a.filmId);
      const s = shotOf(film, a.shot);
      if (await isLocked(shotDirOf(a.filmId, a.shot))) throw new McpToolError('conflict', `La toma ${a.shot} está FIJADA: no se vuelve a generar.`);
      if (!(await latestPromptRevision(a.filmId, a.shot))) throw new McpToolError('invalid', 'La toma no tiene una versión de prompt guardada: usa direct_shot primero.');
      const { job, reused } = await createJob(ctx, { idempotencyKey: a.idempotencyKey, filmId: a.filmId, kind: 'veo:submit-shot', target: a.shot, params: { editSeconds: s.shot.durationSeconds, redo: a.redo } },
        async (jobId) => ({ ledgerId: (await authorizePaidCall(ctx, { filmId: a.filmId, tool: 'generate_video', target: a.shot, approvalId: a.approvalId, jobId })).id }));
      return { ok: true, jobId: job.id, state: job.state, reused, ledgerId: job.ledgerId ?? null };
    }
  }),
  defineTool({
    name: 'generate_image', title: 'Generar imagen', category: 'Producción', phase: 4, status: 'pendiente',
    gap: 'El generador de fotos de continuidad existe solo como script por escena completa (continuidad --generar) sin tope por toma. Falta un adaptador por toma con importe fijo antes de exponerlo.',
    kind: 'paid', scope: 'viralcine.generate', family: 'photography',
    description: 'PAGADO · PENDIENTE. Foto de continuidad de una toma (Gemini imagen). Aún no está conectada al MCP: responde «pendiente» sin gastar nada.',
    input: { ...paidInput, shot: ShotLabelSchema },
    output: jobOut,
    handler: async () => { throw pendingCapability('generate_image', 'Falta el adaptador por toma con importe fijo (hoy solo existe el script por escena).', 4); }
  }),
  defineTool({
    name: 'generate_voice', title: 'Generar voz', category: 'Producción', phase: 4, status: 'pendiente',
    gap: 'El script de voces genera TODAS las voces que faltan de la película (incidente: 46 voces ≈1.500 créditos). Falta un adaptador por toma con límite de caracteres antes de exponerlo.',
    kind: 'paid', scope: 'viralcine.generate', family: 'voice',
    description: 'PAGADO (créditos ElevenLabs) · PENDIENTE. Voz en off de una toma. Aún no está conectada al MCP: responde «pendiente» sin gastar nada.',
    input: { ...paidInput, shot: ShotLabelSchema },
    output: jobOut,
    handler: async () => { throw pendingCapability('generate_voice', 'Falta el adaptador por toma con tope de caracteres (el script actual procesa la película completa).', 4); }
  }),
  defineTool({
    name: 'generate_audio', title: 'Generar música', category: 'Producción', phase: 4, status: 'pendiente',
    gap: 'El script de música (Lyria) trabaja por escena pero no reporta el coste real ni el resultado al MCP. Falta adaptador con importe y resultado verificables.',
    kind: 'paid', scope: 'viralcine.generate', family: 'voice',
    description: 'PAGADO · PENDIENTE. Música original de una escena (Lyria). Aún no está conectada al MCP: responde «pendiente» sin gastar nada.',
    input: { ...paidInput, scene: SceneLabelSchema },
    output: jobOut,
    handler: async () => { throw pendingCapability('generate_audio', 'Falta adaptador con importe y resultado verificables.', 4); }
  })
];
