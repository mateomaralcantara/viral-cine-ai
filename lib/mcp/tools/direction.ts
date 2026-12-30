import { z } from 'zod';
import { planCompleteFilmScenes, SCENE_AGENT_FAMILIES } from '@/lib/v7/orchestration/scene-family-engine';
import { greenStatus, scenePreflight } from '@/lib/v7/production/studio-harness';
import { latestPromptRevision, savePromptRevision, scenePlan, sceneStudioBoard } from '@/lib/v7/production/scene-veo-engine';
import { isLocked } from '@/lib/v7/production/shot-lock';
import { readFilm, recordDecision, requireFilmAccess } from '../film-context';
import { cleanText, FilmIdSchema, SceneLabelSchema, ShotLabelSchema, untrusted } from '../guard';
import { McpToolError } from '../errors';
import { defineTool, out } from './define';
import { shotDirOf, shotOf, stripAuthorizations } from './shared';

export const directionTools = [
  defineTool({
    name: 'plan_film', title: 'Planificar película', category: 'Dirección', phase: 2, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'director',
    description: 'Genera el plan de producción completo con las 12 familias agénticas (41 roles) del Scene Family Engine: pasos por escena y toma, dependencias y puertas de aprobación humana. Solo planifica: providerCalls=0, gasto 0.',
    input: { filmId: FilmIdSchema, includeSteps: z.boolean().default(false) },
    output: out({ plan: z.looseObject({ steps: z.number(), providerCalls: z.literal(0) }) }),
    handler: async (ctx, a) => {
      const { film } = await readFilm(ctx, a.filmId);
      const plan = planCompleteFilmScenes(film);
      const byFamily = Object.fromEntries(SCENE_AGENT_FAMILIES.map((f) => [f.id, plan.steps.filter((s) => s.family === f.id).length]));
      return {
        ok: true,
        plan: { steps: plan.steps.length, scenes: plan.scenes, familyCount: plan.familyCount, roles: SCENE_AGENT_FAMILIES.reduce((n, f) => n + f.agents.length, 0), byFamily, providerCalls: 0, estimatedAdditionalSpendUsd: 0 },
        families: SCENE_AGENT_FAMILIES.map((f) => ({ id: f.id, label: f.label, agents: f.agents })),
        steps: a.includeSteps ? plan.steps.slice(0, 400).map((s) => ({ id: s.id.replace(a.filmId + '/', ''), family: s.family, action: s.action, dependsOn: s.dependsOn.length })) : undefined
      };
    }
  }),
  defineTool({
    name: 'plan_scene', title: 'Planificar escena', category: 'Dirección', phase: 2, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'photography',
    description: 'Plan de una escena: tomas, duración para el proveedor, prompt vigente y análisis inicial (semáforo por toma, problemas y prompt sugerido). Gratis, sin proveedores.',
    input: { filmId: FilmIdSchema, scene: SceneLabelSchema },
    output: out({ scene: z.string(), shots: z.array(z.looseObject({ shotId: z.string() })) }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'read');
      const plan = await scenePlan(a.filmId, a.scene);
      const pre = await scenePreflight(a.filmId, a.scene);
      const shots = await Promise.all(plan.shots.map(async (s) => ({ shotId: s.shotId, title: s.title, editSeconds: s.editSeconds, providerSeconds: s.providerSeconds, spokenText: s.spokenText, prompt: (await latestPromptRevision(a.filmId, s.shotId))?.promptText ?? s.defaultPrompt })));
      return { ok: true, scene: a.scene, title: plan.title, shots, creative: untrusted({ preflight: pre }) };
    }
  }),
  defineTool({
    name: 'direct_shot', title: 'Dirigir toma', category: 'Dirección', phase: 2, status: 'operativa', kind: 'write', scope: 'viralcine.write', family: 'photography',
    description: 'Guarda una versión nueva e inmutable del prompt de una toma (dirección de cámara, acción, luz, frase entre «»). No genera video. Rechaza tomas FIJADAS (aprobadas por el autor).',
    input: { filmId: FilmIdSchema, shot: ShotLabelSchema, prompt: cleanText(3500, 20), reason: cleanText(500, 3) },
    output: out({ revisionId: z.string() }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'write');
      const { film } = await readFilm(ctx, a.filmId);
      shotOf(film, a.shot);
      if (await isLocked(shotDirOf(a.filmId, a.shot))) throw new McpToolError('conflict', `La toma ${a.shot} está FIJADA por el autor: no se cambia desde el MCP.`);
      const rev = await savePromptRevision(a.filmId, a.shot, a.prompt);
      await recordDecision(ctx, a.filmId, 'shot.direct', `${a.shot}: ${a.reason} (rev ${rev.revisionId.slice(0, 12)})`);
      return { ok: true, shot: a.shot, revisionId: rev.revisionId, promptHash: rev.promptHash };
    }
  }),
  defineTool({
    name: 'director_report', title: 'Informe del director', category: 'Dirección', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'director',
    description: 'Estado de la película: escenas en verde (todas sus tomas fijadas), avances montados, episodio, presupuesto estimado/gastado y, si indicas escena, el estado de cada toma con su proveedor. No monta ni gasta nada.',
    input: { filmId: FilmIdSchema, scene: SceneLabelSchema.optional() },
    output: out({ scenes: z.array(z.looseObject({ label: z.string() })) }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'read');
      const green = await greenStatus(a.filmId, { autoMount: false });
      const detail = a.scene ? stripAuthorizations(await sceneStudioBoard(a.filmId, a.scene)) : null;
      return {
        ok: true, scenes: green.scenes, episodio: green.episodio, presupuesto: green.presupuesto,
        sceneDetail: detail ? { scene: a.scene, providerEnabled: detail.providerEnabled, capUsd: detail.capUsd, exposureUsd: detail.exposureUsd, remainingUsd: detail.remainingUsd,
          shots: detail.shots.map((s) => ({ shotId: s.shotId, status: s.status, locked: s.locked, removed: s.removed, videoReady: s.videoReady, mode: s.mode, estimatedUsd: s.estimatedUsd, gate: s.gate, error: s.error })) } : null
      };
    }
  })
];
