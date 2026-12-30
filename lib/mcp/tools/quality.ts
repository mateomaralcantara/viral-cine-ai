import { z } from 'zod';
import { planRepair } from '@/lib/v7/qa/shot-repair-planner';
import type { ShotReview } from '@/lib/v7/qa/shot-vision-review';
import { greenStatus, scenePreflight } from '@/lib/v7/production/studio-harness';
import { latestPromptRevision, readShotRecord, sceneStudioBoard } from '@/lib/v7/production/scene-veo-engine';
import { indexedScenes } from '@/lib/v7/production/scene-approval-board';
import { readFilm, requireFilmAccess } from '../film-context';
import { FilmIdSchema, SceneLabelSchema, ShotLabelSchema, untrusted } from '../guard';
import { filmSpend } from '../finance';
import { verifyAuditChain } from '../audit';
import { defineTool, out } from './define';
import { readJsonFile, shotDirOf, shotFlags, shotOf, storedReviews, stripAuthorizations } from './shared';
import path from 'node:path';

export const qualityTools = [
  defineTool({
    name: 'inspect_shot', title: 'Inspeccionar toma', category: 'Calidad', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'quality',
    description: 'Todo lo que se sabe de una toma: estado del proveedor, versión de prompt, puerta de calidad (Quality Gate), informes del revisor guardados, continuidad, si está fijada o quitada. No llama a nadie.',
    input: { filmId: FilmIdSchema, shot: ShotLabelSchema },
    output: out({ shot: z.string() }),
    handler: async (ctx, a) => {
      const { film } = await readFilm(ctx, a.filmId);
      const s = shotOf(film, a.shot);
      const rec = await readShotRecord(a.filmId, a.shot).catch(() => null);
      const rev = await latestPromptRevision(a.filmId, a.shot).catch(() => null);
      const flags = await shotFlags(a.filmId, a.shot);
      const reviews = await storedReviews(a.filmId, a.shot);
      return {
        ok: true, shot: a.shot, title: s.shot.title, seconds: s.shot.durationSeconds, onCamera: s.shot.metadata?.onCameraDialogue === true,
        provider: rec ? stripAuthorizations({ status: rec.status, model: rec.model, estimatedUsd: rec.estimatedUsd, operationKnown: Boolean(rec.operationName), error: rec.error ?? null, updatedAt: rec.updatedAt }) : null,
        prompt: rev ? { revisionId: rev.revisionId, createdAt: rev.createdAt } : null,
        locked: flags.locked, removed: flags.removed, gate: flags.gate, continuity: flags.continuity,
        reviews: untrusted(reviews.slice(0, 3))
      };
    }
  }),
  defineTool({
    name: 'inspect_scene', title: 'Inspeccionar escena', category: 'Calidad', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'quality',
    description: 'Inspección de una escena completa: estado de cada toma, puertas de calidad, análisis inicial y gasto comprometido por el estudio en esa escena. Gratis.',
    input: { filmId: FilmIdSchema, scene: SceneLabelSchema },
    output: out({ scene: z.string(), shots: z.array(z.looseObject({ shotId: z.string() })) }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'read');
      const board = stripAuthorizations(await sceneStudioBoard(a.filmId, a.scene));
      const pre = await scenePreflight(a.filmId, a.scene);
      return {
        ok: true, scene: a.scene, title: board.title, exposureUsd: board.exposureUsd, capUsd: board.capUsd, providerEnabled: board.providerEnabled,
        shots: board.shots.map((s) => ({ shotId: s.shotId, status: s.status, locked: s.locked, removed: s.removed, videoReady: s.videoReady, gate: s.gate, error: s.error })),
        preflight: untrusted({ nota: (pre as { nota?: number }).nota, tomas: (pre as { tomas?: unknown[] }).tomas?.slice(0, 40) })
      };
    }
  }),
  defineTool({
    name: 'repair_shot', title: 'Plan de reparación', category: 'Calidad', phase: 3, status: 'parcial', gap: 'Devuelve el plan de reparación local (recorte, tramo limpio, deflicker, silencio) del Shot Repair Planner. Ejecutarlo (scripts/reparar-tomas.ts) aún no está conectado como trabajo MCP.',
    kind: 'read', scope: 'viralcine.read', family: 'repair',
    description: 'A partir del último informe del revisor, calcula cómo reparar la toma GRATIS con ffmpeg (recortar texto, quitar el tramo con fallo, deflicker) y qué solo se arregla regenerando (pagado). No modifica nada.',
    input: { filmId: FilmIdSchema, shot: ShotLabelSchema, attempt: z.number().int().min(1).max(3).default(1) },
    output: out({ plan: z.looseObject({}).nullable() }),
    handler: async (ctx, a) => {
      const { film } = await readFilm(ctx, a.filmId);
      const s = shotOf(film, a.shot);
      const files = await storedReviews(a.filmId, a.shot);
      if (!files.length) return { ok: true, plan: null, note: 'La toma no tiene informe del revisor: no hay base para un plan.' };
      const full = await readJsonFile<ShotReview>(path.join(shotDirOf(a.filmId, a.shot), 'calidad', files[0].file));
      if (!full) return { ok: true, plan: null, note: 'Informe ilegible.' };
      const plan = planRepair(full, Math.min(8, s.shot.durationSeconds), a.attempt, { onCamera: s.shot.metadata?.onCameraDialogue === true });
      return { ok: true, plan, basedOn: files[0].file, needsPaidRegeneration: plan.unfixable.length > 0, executed: false };
    }
  }),
  defineTool({
    name: 'audit_film', title: 'Auditar película', category: 'Calidad', phase: 5, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'approval',
    description: 'Auditoría completa: escenas en verde, tomas que pasan o no la puerta de calidad, notas medias del revisor, gasto (MCP + estudio) y validez de la cadena de auditoría. Gratis.',
    input: { filmId: FilmIdSchema },
    output: out({ summary: z.looseObject({}) }),
    handler: async (ctx, a) => {
      const { film } = await readFilm(ctx, a.filmId);
      const green = await greenStatus(a.filmId, { autoMount: false });
      let pass = 0, fail = 0, noGate = 0, scoreSum = 0, scoreN = 0;
      const failing: string[] = [];
      for (const sc of indexedScenes(film)) for (const { label } of sc.shots) {
        const f = await shotFlags(a.filmId, label);
        if (!f.gate) noGate++; else if (f.gate.pass) pass++; else { fail++; failing.push(label); }
        const r = (await storedReviews(a.filmId, label))[0];
        if (typeof r?.puntuacion === 'number') { scoreSum += r.puntuacion; scoreN++; }
      }
      const spend = await filmSpend(a.filmId, async () => green.presupuesto.spent);
      return {
        ok: true,
        summary: { scenes: green.scenes.length, greenScenes: green.scenes.filter((s) => s.verde).length, gatePass: pass, gateFail: fail, gateMissing: noGate, averageScore: scoreN ? Math.round((scoreSum / scoreN) * 10) / 10 : null, episodeReady: green.episodio.verde },
        failingShots: failing.slice(0, 50), spend: { mcp: spend.mcp, studioExposureUsd: spend.studioExposureUsd, estimate: green.presupuesto },
        auditChain: await verifyAuditChain()
      };
    }
  })
];
