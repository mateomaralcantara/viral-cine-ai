/**
 * Financial Guard: el único camino hacia un gasto externo desde el MCP.
 *
 * Inviolable:
 *  - Consultar, planificar y estimar NUNCA llama a proveedores (coste 0 garantizado por diseño: este módulo
 *    solo lee disco y calcula).
 *  - Toda generación pagada exige: interruptor de pago abierto en el Control Center + LOCK-PAID-APIS
 *    abierto en .env + scope viralcine.generate + autorización aprobada POR UNA PERSONA en el Control Center
 *    (el modelo cliente puede pedirla, nunca aprobarla) + presupuesto disponible + límite de uso.
 *  - La autorización es de un solo uso, por importe, herramienta, película y objetivo exactos, y caduca.
 *  - Un cobro incierto queda «uncertain»: bloquea presupuesto y nunca se reintenta solo.
 *  - Sin cambio de proveedor pagado: la autorización fija el proveedor.
 */
import { randomUUID } from 'node:crypto';
import { BUDGET_RATES, estimateFilmBudget } from '@/lib/v7/creation/budget-estimate';
import { readV7FilmBundle } from '@/lib/v7/storage/film-store';
import { indexedScenes } from '@/lib/v7/production/scene-approval-board';
import type { McpContext } from './context';
import { blocked, forbidden, McpToolError } from './errors';
import { getSettings, paidApisUnlockedByEnv, safeMaxSingleCallUsd, SPEND_APPROVER_ROLES, type Role } from './permissions';
import { rateLimit, RATE_RULES } from './rate-limit';
import { mcpPath, readJson, updateJson } from './store';

export type PaidTool = 'generate_video' | 'generate_image' | 'generate_voice' | 'generate_audio';
export const PAID_PROVIDER: Record<PaidTool, string> = {
  generate_video: 'google-veo', generate_image: 'google-gemini-image', generate_voice: 'elevenlabs', generate_audio: 'google-lyria'
};

export type SpendApproval = {
  id: string; filmId: string; orgId: string; tool: PaidTool; provider: string; target: string;
  estimatedUsd: number; reason: string; requestedBy: string; clientId: string; requestedAt: string;
  status: 'pending' | 'approved' | 'denied' | 'consumed' | 'expired';
  decidedBy?: string; decidedAt?: string; expiresAt: string; consumedByJob?: string;
};
export type LedgerEntry = {
  id: string; filmId: string; orgId: string; approvalId: string; jobId?: string; tool: PaidTool; provider: string; target: string;
  amountUsd: number; state: 'reserved' | 'committed' | 'released' | 'uncertain'; createdAt: string; updatedAt: string; note?: string;
};
type Budget = { capUsd: number; setBy: string; at: string };

const approvalsFile = () => mcpPath('spend-approvals.json');
const ledgerFile = () => mcpPath('spend-ledger.json');
const budgetsFile = () => mcpPath('budgets.json');
const round = (n: number) => Math.round(n * 100) / 100;
const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

// ---------- estimación (gratis, sin proveedores) ----------

export function veoRate() {
  const v = Number(process.env.V7_VEO_USD_PER_SECOND || BUDGET_RATES.veoPerSecond);
  return Number.isFinite(v) && v > 0 && v <= 10 ? v : BUDGET_RATES.veoPerSecond;
}
const snapSeconds = (s: number) => (s <= 4 ? 4 : s <= 6 ? 6 : 8);

export async function estimateTool(filmId: string, tool: PaidTool, target: string): Promise<{ usd: number; detail: string }> {
  const { film } = await readV7FilmBundle(filmId);
  const scenes = indexedScenes(film);
  const shot = scenes.flatMap((s) => s.shots).find((x) => x.label === target);
  switch (tool) {
    case 'generate_video': {
      if (!shot) throw new McpToolError('invalid', 'La toma ' + target + ' no existe.');
      const secs = snapSeconds(Math.min(8, shot.shot.durationSeconds));
      return { usd: round(secs * veoRate()), detail: `${secs} s × US$${veoRate()}/s (Veo)` };
    }
    case 'generate_image':
      if (!shot) throw new McpToolError('invalid', 'La toma ' + target + ' no existe.');
      return { usd: BUDGET_RATES.photo, detail: 'Foto de continuidad (Gemini imagen)' };
    case 'generate_voice': {
      const scene = scenes.find((s) => s.label === target.slice(0, 3));
      if (!scene) throw new McpToolError('invalid', 'La escena de ' + target + ' no existe.');
      const chars = scene.shots.reduce((n, s) => n + (s.shot.spokenText?.length ?? 0), 0);
      return { usd: 0, detail: `~${chars} caracteres del plan de ElevenLabs (se descuentan créditos, no dólares)` };
    }
    case 'generate_audio': {
      const scene = scenes.find((s) => s.label === target);
      if (!scene) throw new McpToolError('invalid', 'La escena ' + target + ' no existe.');
      const secs = scene.shots.reduce((n, s) => n + s.shot.durationSeconds, 0);
      return { usd: round(Math.ceil(secs / 30) * BUDGET_RATES.musicPer30s), detail: `${secs} s de música (Lyria)` };
    }
  }
}

export async function estimateFilm(filmId: string) {
  const { film } = await readV7FilmBundle(filmId);
  const shots = indexedScenes(film).flatMap((s) => s.shots);
  const seconds = shots.reduce((n, s) => n + snapSeconds(Math.min(8, s.shot.durationSeconds)), 0);
  return estimateFilmBudget({ seconds, shots: shots.length, rates: { veoPerSecond: veoRate() } as unknown as Partial<typeof BUDGET_RATES> });
}

// ---------- presupuesto y gasto ----------

export async function readBudgets() { return readJson<Record<string, Budget>>(budgetsFile(), {}); }
export async function readLedger() { return readJson<LedgerEntry[]>(ledgerFile(), []); }
export async function readApprovals() { return readJson<SpendApproval[]>(approvalsFile(), []); }

export async function filmBudget(filmId: string) {
  const b = (await readBudgets())[filmId];
  if (b) return { capUsd: b.capUsd, source: 'control-center' as const, setBy: b.setBy, at: b.at };
  const { film } = await readV7FilmBundle(filmId);
  return { capUsd: film.budgetUsd, source: 'film' as const };
}

export async function setFilmBudget(filmId: string, capUsd: number, by: string) {
  if (!Number.isFinite(capUsd) || capUsd < 0 || capUsd > 100000) throw new Error('Presupuesto inválido.');
  return updateJson<Record<string, Budget>, Budget>(budgetsFile(), {}, (all) => {
    const b = { capUsd: round(capUsd), setBy: by, at: new Date().toISOString() };
    return { next: { ...all, [filmId]: b }, result: b };
  });
}

/** Gasto del MCP (libro propio) + gasto del estudio por escena (registros Veo existentes). */
export async function filmSpend(filmId: string, studioExposure?: () => Promise<number>) {
  const ledger = (await readLedger()).filter((e) => e.filmId === filmId);
  const sum = (state: LedgerEntry['state']) => round(ledger.filter((e) => e.state === state).reduce((n, e) => n + e.amountUsd, 0));
  const mcp = { reserved: sum('reserved'), committed: sum('committed'), uncertain: sum('uncertain'), released: sum('released') };
  const studio = studioExposure ? await studioExposure().catch(() => 0) : 0;
  return { mcp, studioExposureUsd: round(studio), exposureUsd: round(mcp.reserved + mcp.committed + mcp.uncertain), entries: ledger.slice(-50).reverse() };
}

// ---------- autorizaciones ----------

export async function requestSpendApproval(ctx: McpContext, input: { filmId: string; tool: PaidTool; target: string; reason: string }) {
  const est = await estimateTool(input.filmId, input.tool, input.target);
  const approval: SpendApproval = {
    id: 'spa_' + randomUUID(), filmId: input.filmId, orgId: ctx.orgId, tool: input.tool, provider: PAID_PROVIDER[input.tool], target: input.target,
    estimatedUsd: est.usd, reason: input.reason.slice(0, 500), requestedBy: ctx.userId, clientId: ctx.clientId,
    requestedAt: new Date().toISOString(), status: 'pending', expiresAt: new Date(Date.now() + APPROVAL_TTL_MS).toISOString()
  };
  await updateJson<SpendApproval[], void>(approvalsFile(), [], (all) => {
    const open = all.filter((a) => a.orgId === ctx.orgId && a.status === 'pending').length;
    if (open >= 50) throw blocked('Demasiadas autorizaciones pendientes: revísalas en el Control Center.');
    return { next: [...all, approval], result: undefined };
  });
  return { approval, estimateDetail: est.detail };
}

/** Solo el Control Center llama a esto, con sesión local de administrador y un usuario aprobador. */
export async function decideSpendApproval(id: string, decision: 'approved' | 'denied', by: { userId: string; role: Role }) {
  if (!SPEND_APPROVER_ROLES.includes(by.role)) throw forbidden('Solo owner o productor aprueban gasto.');
  return updateJson<SpendApproval[], SpendApproval>(approvalsFile(), [], (all) => {
    const a = all.find((x) => x.id === id);
    if (!a) throw new McpToolError('not_found', 'Autorización no encontrada.');
    if (a.status !== 'pending') throw new McpToolError('conflict', 'La autorización ya está ' + a.status + '.');
    if (Date.parse(a.expiresAt) < Date.now()) { a.status = 'expired'; return { next: all, result: a }; }
    a.status = decision; a.decidedBy = by.userId; a.decidedAt = new Date().toISOString();
    return { next: all, result: a };
  });
}

/**
 * Comprueba TODO y, si pasa, consume la autorización y reserva el importe en el libro, de forma atómica.
 * Devuelve la entrada del libro (reserved). El llamador debe cerrar con settleLedger.
 */
export async function authorizePaidCall(ctx: McpContext, input: { filmId: string; tool: PaidTool; target: string; approvalId: string; jobId: string }) {
  const settings = await getSettings();
  if (settings.paidBlocked) throw blocked('Generación pagada bloqueada por el interruptor general del MCP Control Center.');
  if (!paidApisUnlockedByEnv()) throw blocked('LOCK-PAID-APIS activo: ALLOW_PAID_GENERATION y ALLOW_EXTERNAL_API_CALLS no están en true en .env.local.');
  if (!ctx.scopes.includes('viralcine.generate')) throw forbidden('Falta el scope viralcine.generate en esta conexión.');
  const est = await estimateTool(input.filmId, input.tool, input.target);
  const cap = (await filmBudget(input.filmId)).capUsd;
  // Tope por llamada: VIRALCINE_MCP_MAX_SINGLE_CALL_USD si el dueño lo fija; si no, SAFE_MAX_SINGLE_CALL_USD (LOCK-PAID-APIS).
  const ownMax = Number(process.env.VIRALCINE_MCP_MAX_SINGLE_CALL_USD);
  const mcpMax = Number.isFinite(ownMax) && ownMax > 0 ? ownMax : safeMaxSingleCallUsd();

  return updateJson<SpendApproval[], LedgerEntry>(approvalsFile(), [], async (approvals) => {
    const a = approvals.find((x) => x.id === input.approvalId);
    if (!a || a.orgId !== ctx.orgId) throw new McpToolError('spend_approval_required', 'Autorización de gasto inexistente. Pide una con request_spend_approval y espera a que una persona la apruebe en el Control Center.');
    if (a.status === 'pending') throw new McpToolError('spend_approval_required', 'La autorización ' + a.id + ' sigue pendiente de aprobación humana en el Control Center.');
    if (a.status !== 'approved') throw new McpToolError('spend_approval_required', 'La autorización está ' + a.status + ' y no sirve.');
    if (Date.parse(a.expiresAt) < Date.now()) throw new McpToolError('spend_approval_required', 'La autorización caducó.');
    if (a.filmId !== input.filmId || a.tool !== input.tool || a.target !== input.target) throw new McpToolError('spend_approval_required', 'La autorización es para otra película, herramienta u objetivo.');
    if (a.provider !== PAID_PROVIDER[input.tool]) throw new McpToolError('spend_approval_required', 'La autorización fija otro proveedor: no se cambia de proveedor pagado.');
    if (round(est.usd) > round(a.estimatedUsd)) throw new McpToolError('spend_approval_required', `El coste actual (US$${est.usd}) supera lo aprobado (US$${a.estimatedUsd}). Pide una autorización nueva.`);
    if (est.usd > mcpMax) throw new McpToolError('budget_exceeded', `La llamada cuesta US$${est.usd}; tope por llamada US$${mcpMax} (VIRALCINE_MCP_MAX_SINGLE_CALL_USD o SAFE_MAX_SINGLE_CALL_USD).`);
    const entry = await updateJson<LedgerEntry[], LedgerEntry>(ledgerFile(), [], (ledger) => {
      const film = ledger.filter((e) => e.filmId === input.filmId && e.state !== 'released');
      const exposure = film.reduce((n, e) => n + e.amountUsd, 0);
      if (exposure + est.usd > cap + 0.000001) throw new McpToolError('budget_exceeded', `Presupuesto insuficiente: comprometido US$${round(exposure)} de US$${cap}; esta llamada US$${est.usd}.`);
      const rl = rateLimit('paid:' + ctx.orgId, RATE_RULES.paid);
      if (!rl.allowed) throw new McpToolError('rate_limited', 'Límite de generaciones pagadas por hora alcanzado.', { retryAfterS: rl.retryAfterS });
      const e: LedgerEntry = { id: 'led_' + randomUUID(), filmId: input.filmId, orgId: ctx.orgId, approvalId: a.id, jobId: input.jobId, tool: input.tool, provider: a.provider, target: input.target,
        amountUsd: round(Math.max(est.usd, 0)), state: 'reserved', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      return { next: [...ledger, e], result: e };
    });
    a.status = 'consumed'; a.consumedByJob = input.jobId;
    return { next: approvals, result: entry };
  });
}

export async function settleLedger(id: string, state: 'committed' | 'released' | 'uncertain', note?: string) {
  return updateJson<LedgerEntry[], LedgerEntry | null>(ledgerFile(), [], (ledger) => {
    const e = ledger.find((x) => x.id === id);
    if (!e) return { next: ledger, result: null };
    // Un cobro confirmado o incierto nunca vuelve a "released" automáticamente.
    if (e.state === 'committed' || (e.state === 'uncertain' && state === 'released')) return { next: ledger, result: e };
    e.state = state; e.updatedAt = new Date().toISOString(); if (note) e.note = note.slice(0, 300);
    return { next: ledger, result: e };
  });
}

/** Conciliación manual (Control Center): una persona decide si un cobro incierto ocurrió o no. */
export async function reconcileUncertain(id: string, charged: boolean, by: string) {
  return updateJson<LedgerEntry[], LedgerEntry>(ledgerFile(), [], (ledger) => {
    const e = ledger.find((x) => x.id === id);
    if (!e || e.state !== 'uncertain') throw new McpToolError('conflict', 'Solo se concilian entradas inciertas.');
    e.state = charged ? 'committed' : 'released'; e.updatedAt = new Date().toISOString(); e.note = 'Conciliado por ' + by;
    return { next: ledger, result: e };
  });
}
