import { z } from 'zod';
import { indexedScenes } from '@/lib/v7/production/scene-approval-board';
import { sceneExposureUsd } from '@/lib/v7/production/scene-veo-engine';
import { readFilm, recordDecision, requireFilmAccess } from '../film-context';
import { cleanText, FilmIdSchema } from '../guard';
import { estimateFilm, estimateTool, filmBudget, filmSpend, readApprovals, requestSpendApproval, type PaidTool } from '../finance';
import { getSettings, paidApisUnlockedByEnv } from '../permissions';
import { defineTool, out } from './define';

const PaidToolSchema = z.enum(['generate_video', 'generate_image', 'generate_voice', 'generate_audio']);
const Target = z.string().regex(/^E\d{2}(-P\d{2})?$/, 'Objetivo: E01 (escena) o E01-P03 (toma).');

async function studioExposure(filmId: string) {
  const { film } = await import('@/lib/v7/storage/film-store').then((m) => m.readV7FilmBundle(filmId));
  let total = 0;
  for (const sc of indexedScenes(film)) total += await sceneExposureUsd(filmId, sc.label).catch(() => 0);
  return total;
}

export const financeTools = [
  defineTool({
    name: 'estimate_cost', title: 'Estimar coste', category: 'Finanzas', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'finance',
    description: 'Estima el coste de la película completa (video, fotos, revisión, música, margen de correcciones) o de una generación concreta. Solo calcula: nunca llama a proveedores.',
    input: { filmId: FilmIdSchema, tool: PaidToolSchema.optional(), target: Target.optional() },
    output: out({ totalUsd: z.number() }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'read');
      if (a.tool && a.target) { const e = await estimateTool(a.filmId, a.tool as PaidTool, a.target); return { ok: true, totalUsd: e.usd, detail: e.detail, providerCalls: 0 }; }
      const e = await estimateFilm(a.filmId);
      return { ok: true, totalUsd: e.total, breakdown: e.partidas, seconds: e.seconds, shots: e.shots, note: e.nota, providerCalls: 0 };
    }
  }),
  defineTool({
    name: 'get_budget', title: 'Ver presupuesto', category: 'Finanzas', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'finance',
    description: 'Presupuesto de la película (fijado por una persona en el Control Center), lo comprometido, lo disponible y si el pago está bloqueado (interruptor general y LOCK-PAID-APIS).',
    input: { filmId: FilmIdSchema },
    output: out({ capUsd: z.number(), availableUsd: z.number() }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'read');
      const b = await filmBudget(a.filmId);
      const s = await filmSpend(a.filmId);
      const settings = await getSettings();
      return { ok: true, capUsd: b.capUsd, source: b.source, committedUsd: s.exposureUsd, availableUsd: Math.max(0, Math.round((b.capUsd - s.exposureUsd) * 100) / 100), paidBlockedBySwitch: settings.paidBlocked, paidBlockedByEnv: !paidApisUnlockedByEnv(), studioSceneCapUsd: Number(process.env.V7_SCENE_MAX_USD || 0) };
    }
  }),
  defineTool({
    name: 'get_spend', title: 'Ver gasto', category: 'Finanzas', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'finance',
    description: 'Gasto real: libro del MCP (reservado, confirmado, incierto, liberado) y gasto comprometido por el estudio en Veo por escena. Incluye autorizaciones de gasto y su estado.',
    input: { filmId: FilmIdSchema },
    output: out({ exposureUsd: z.number() }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'read');
      const s = await filmSpend(a.filmId, () => studioExposure(a.filmId));
      const approvals = (await readApprovals()).filter((x) => x.filmId === a.filmId && x.orgId === ctx.orgId).slice(-20).reverse()
        .map((x) => ({ id: x.id, tool: x.tool, target: x.target, estimatedUsd: x.estimatedUsd, status: x.status, requestedAt: x.requestedAt, decidedAt: x.decidedAt ?? null }));
      return { ok: true, exposureUsd: s.exposureUsd, mcp: s.mcp, studioExposureUsd: s.studioExposureUsd, ledger: s.entries.map((e) => ({ id: e.id, tool: e.tool, target: e.target, amountUsd: e.amountUsd, state: e.state, at: e.updatedAt })), approvals };
    }
  }),
  defineTool({
    name: 'request_spend_approval', title: 'Pedir autorización de gasto', category: 'Finanzas', phase: 4, status: 'operativa', kind: 'approval', scope: 'viralcine.write', family: 'approval',
    description: 'Pide a una PERSONA que apruebe un gasto concreto (herramienta, toma/escena, importe estimado). Queda PENDIENTE hasta que el owner o productor la apruebe en el MCP Control Center; tú no puedes aprobarla. Devuelve el approvalId para usarlo luego en la generación.',
    input: { filmId: FilmIdSchema, tool: PaidToolSchema, target: Target, reason: cleanText(500, 5) },
    output: out({ approvalId: z.string(), status: z.literal('pending'), estimatedUsd: z.number() }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'write');
      await readFilm(ctx, a.filmId);
      const r = await requestSpendApproval(ctx, { filmId: a.filmId, tool: a.tool as PaidTool, target: a.target, reason: a.reason });
      await recordDecision(ctx, a.filmId, 'spend.request', `${a.tool} ${a.target} US$${r.approval.estimatedUsd}: ${a.reason}`);
      return { ok: true, approvalId: r.approval.id, status: 'pending', estimatedUsd: r.approval.estimatedUsd, detail: r.estimateDetail, expiresAt: r.approval.expiresAt, approveAt: ctx.baseUrl + '/v7/mcp' };
    }
  })
];
