/**
 * Job Dispatcher: trabajos persistentes con jobId, idempotencia, leases, checkpoints y reconciliación.
 * Las herramientas de producción devuelven un jobId al instante; nunca mantienen abierta la conexión HTTP.
 *
 * Ejecutores reales conectados:
 *  - harness:<tipo>  → studio-harness (proceso aparte de los scripts del estudio, con su registro en disco).
 *  - veo:submit-shot → scene-veo-engine.submitSceneShot (PAGADO; solo tras authorizePaidCall).
 * Recuperación tras fallos: un trabajo «running» con el lease vencido se reencola si es gratuito,
 * y pasa a «blocked-unknown» si es pagado (cobro incierto: nunca se repite solo).
 */
import { randomUUID } from 'node:crypto';
import type { McpContext } from './context';
import { McpToolError } from './errors';
import { settleLedger } from './finance';
import { mcpPath, readJson, updateJson } from './store';

export type JobState = 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'blocked-unknown' | 'cancelled';
export type Job = {
  id: string; idempotencyKey: string; orgId: string; userId: string; clientId: string; filmId: string;
  kind: string; target: string; params: Record<string, unknown>; paid: boolean; ledgerId?: string;
  state: JobState; attempts: number; maxAttempts: number; leaseUntil?: string; pauseRequested?: boolean;
  createdAt: string; updatedAt: string; startedAt?: string; finishedAt?: string;
  checkpoints: Array<{ at: string; step: string; detail?: string }>;
  result?: Record<string, unknown>; error?: string;
};
export type JobReport = { checkpoint: (step: string, detail?: string) => Promise<void>; job: Job };
export type JobOutcome =
  | { state: 'completed'; result: Record<string, unknown> }
  | { state: 'failed'; error: string; retryable: boolean }
  | { state: 'blocked-unknown'; error: string }
  | { state: 'running'; result: Record<string, unknown> };   // sigue en un proceso externo (harness)
export type JobExecutor = { paid: boolean; run: (job: Job, report: JobReport) => Promise<JobOutcome>; poll?: (job: Job) => Promise<JobOutcome | null> };

const jobsFile = () => mcpPath('jobs.json');
const LEASE_MS = 10 * 60 * 1000;
const executors = new Map<string, JobExecutor>();

export function registerExecutor(kind: string, executor: JobExecutor) { executors.set(kind, executor); }
export function hasExecutor(kind: string) { return executors.has(kind); }
export function executorKinds() { return [...executors.keys()]; }

export async function listJobs(filter: { orgId?: string; filmId?: string; state?: JobState; limit?: number } = {}) {
  const all = await readJson<Job[]>(jobsFile(), []);
  return all.filter((j) => (!filter.orgId || j.orgId === filter.orgId) && (!filter.filmId || j.filmId === filter.filmId) && (!filter.state || j.state === filter.state))
    .slice(-(filter.limit ?? 200)).reverse();
}

export async function getJob(id: string) {
  return (await readJson<Job[]>(jobsFile(), [])).find((j) => j.id === id) ?? null;
}

async function patchJob(id: string, fn: (j: Job) => void) {
  return updateJson<Job[], Job | null>(jobsFile(), [], (all) => {
    const j = all.find((x) => x.id === id);
    if (!j) return { next: all, result: null };
    fn(j); j.updatedAt = new Date().toISOString();
    return { next: all, result: { ...j } };
  });
}

/**
 * Crea (o devuelve, si ya existe con la misma idempotencyKey) un trabajo persistente.
 * `beforeInsert` corre bajo el mismo candado: ahí se consume la autorización de gasto, para que dos
 * llamadas concurrentes con la misma clave nunca cobren dos veces.
 */
export async function createJob(ctx: McpContext, input: { idempotencyKey: string; filmId: string; kind: string; target: string; params?: Record<string, unknown>; maxAttempts?: number },
  beforeInsert?: (jobId: string) => Promise<{ ledgerId?: string } | void>) {
  const executor = executors.get(input.kind);
  if (!executor) throw new McpToolError('pending_capability', 'No hay ejecutor real para «' + input.kind + '».');
  const created = await updateJson<Job[], { job: Job; reused: boolean }>(jobsFile(), [], async (all) => {
    const existing = all.find((j) => j.orgId === ctx.orgId && j.idempotencyKey === input.idempotencyKey);
    if (existing) {
      if (existing.kind !== input.kind || existing.filmId !== input.filmId || existing.target !== input.target) {
        throw new McpToolError('conflict', 'Esa idempotencyKey ya se usó para otro trabajo.');
      }
      return { next: all, result: { job: existing, reused: true } };
    }
    const id = 'job_' + randomUUID();
    const extra = beforeInsert ? await beforeInsert(id) : undefined;
    const now = new Date().toISOString();
    const job: Job = {
      id, idempotencyKey: input.idempotencyKey, orgId: ctx.orgId, userId: ctx.userId, clientId: ctx.clientId, filmId: input.filmId,
      kind: input.kind, target: input.target, params: input.params ?? {}, paid: executor.paid, ledgerId: extra ? extra.ledgerId : undefined,
      state: 'queued', attempts: 0, maxAttempts: executor.paid ? 1 : Math.max(1, Math.min(5, input.maxAttempts ?? 3)),
      createdAt: now, updatedAt: now, checkpoints: [{ at: now, step: 'queued' }]
    };
    return { next: [...all, job], result: { job, reused: false } };
  });
  if (!created.reused) void dispatch(created.job.id);
  return created;
}

/** Ejecuta un trabajo en segundo plano con lease. Nunca lanza: los errores quedan en el trabajo. */
export async function dispatch(id: string): Promise<Job | null> {
  const claimed = await updateJson<Job[], Job | null>(jobsFile(), [], (all) => {
    const j = all.find((x) => x.id === id);
    if (!j || j.state !== 'queued') return { next: all, result: null };
    const now = new Date();
    j.state = 'running'; j.attempts += 1; j.startedAt = j.startedAt ?? now.toISOString();
    j.leaseUntil = new Date(now.getTime() + LEASE_MS).toISOString(); j.updatedAt = now.toISOString();
    j.checkpoints.push({ at: now.toISOString(), step: 'running', detail: 'intento ' + j.attempts });
    return { next: all, result: { ...j } };
  });
  if (!claimed) return null;
  const executor = executors.get(claimed.kind);
  if (!executor) return finish(claimed, { state: 'failed', error: 'Ejecutor no disponible.', retryable: false });
  const report: JobReport = {
    job: claimed,
    checkpoint: async (step, detail) => {
      await patchJob(id, (j) => { j.checkpoints.push({ at: new Date().toISOString(), step, detail: detail?.slice(0, 300) }); j.leaseUntil = new Date(Date.now() + LEASE_MS).toISOString(); });
    }
  };
  let outcome: JobOutcome;
  try {
    outcome = await executor.run(claimed, report);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    outcome = executor.paid ? { state: 'blocked-unknown', error: msg } : { state: 'failed', error: msg, retryable: true };
  }
  return finish(claimed, outcome);
}

async function finish(job: Job, outcome: JobOutcome): Promise<Job | null> {
  const ex = executors.get(job.kind);
  const updated = await patchJob(job.id, (j) => {
    const at = new Date().toISOString();
    if (outcome.state === 'running') {
      j.result = outcome.result; j.leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();
      j.checkpoints.push({ at, step: 'external-running' });
      return;
    }
    if (outcome.state === 'failed' && outcome.retryable && !j.paid && j.attempts < j.maxAttempts && !j.pauseRequested) {
      j.state = 'queued'; j.error = outcome.error.slice(0, 400); j.leaseUntil = undefined;
      j.checkpoints.push({ at, step: 'retry-scheduled', detail: outcome.error.slice(0, 200) });
      return;
    }
    j.state = outcome.state; j.finishedAt = at; j.leaseUntil = undefined;
    if (outcome.state === 'completed') j.result = outcome.result; else j.error = outcome.error.slice(0, 400);
    j.checkpoints.push({ at, step: outcome.state, detail: outcome.state === 'completed' ? undefined : outcome.error.slice(0, 200) });
  });
  if (updated?.ledgerId && updated.paid) {
    if (updated.state === 'completed' || (updated.state === 'running' && outcome.state === 'running')) await settleLedger(updated.ledgerId, 'committed');
    else if (updated.state === 'blocked-unknown') await settleLedger(updated.ledgerId, 'uncertain', updated.error);
    else if (updated.state === 'failed') await settleLedger(updated.ledgerId, 'released', updated.error);
  }
  if (updated?.state === 'queued' && ex) void dispatch(updated.id);
  return updated;
}

/**
 * Reconciliación: consulta trabajos externos (harness) y recupera leases vencidos.
 * Se llama al leer estados; es idempotente.
 */
export async function reconcileJobs(now = Date.now()) {
  const all = await readJson<Job[]>(jobsFile(), []);
  const changes: string[] = [];
  for (const j of all.filter((x) => x.state === 'running')) {
    const ex = executors.get(j.kind);
    if (ex?.poll) {
      const out = await ex.poll(j).catch(() => null);
      if (out && out.state !== 'running') { await finish(j, out); changes.push(j.id + '→' + out.state); continue; }
      if (out?.state === 'running') { await patchJob(j.id, (x) => { x.leaseUntil = new Date(now + LEASE_MS).toISOString(); }); continue; }
    }
    if (j.leaseUntil && Date.parse(j.leaseUntil) < now) {
      if (j.paid) {
        await finish(j, { state: 'blocked-unknown', error: 'El proceso se interrumpió durante una operación pagada: concilia manualmente en el Control Center. No se reintenta.' });
        changes.push(j.id + '→blocked-unknown');
      } else if (j.attempts < j.maxAttempts) {
        await patchJob(j.id, (x) => { x.state = 'queued'; x.leaseUntil = undefined; x.checkpoints.push({ at: new Date(now).toISOString(), step: 'lease-expired-requeued' }); });
        void dispatch(j.id);
        changes.push(j.id + '→queued');
      } else {
        await finish(j, { state: 'failed', error: 'Lease vencido y sin intentos restantes.', retryable: false });
        changes.push(j.id + '→failed');
      }
    }
  }
  return changes;
}

export async function pauseJob(ctx: McpContext, id: string) {
  const j = await getJob(id);
  if (!j || j.orgId !== ctx.orgId) throw new McpToolError('not_found', 'Trabajo no encontrado.');
  if (j.state === 'queued') return patchJob(id, (x) => { x.state = 'paused'; x.checkpoints.push({ at: new Date().toISOString(), step: 'paused', detail: ctx.userId }); });
  if (j.state === 'running') {
    if (j.paid || j.kind.startsWith('harness:')) {
      throw new McpToolError('pending_capability', 'Este trabajo ya corre en un proceso externo o es una operación pagada en curso: no se puede pausar sin riesgo. Espera a que termine o detén el proceso desde el estudio.');
    }
    return patchJob(id, (x) => { x.pauseRequested = true; x.checkpoints.push({ at: new Date().toISOString(), step: 'pause-requested', detail: ctx.userId }); });
  }
  throw new McpToolError('conflict', 'El trabajo está ' + j.state + ': no se puede pausar.');
}

export async function resumeJob(ctx: McpContext, id: string) {
  const j = await getJob(id);
  if (!j || j.orgId !== ctx.orgId) throw new McpToolError('not_found', 'Trabajo no encontrado.');
  if (j.state === 'blocked-unknown') throw new McpToolError('uncertain_charge', 'Cobro incierto: una persona debe conciliarlo en el Control Center. Nunca se reintenta automáticamente.');
  if (j.state !== 'paused') throw new McpToolError('conflict', 'Solo se reanudan trabajos en pausa (estado actual: ' + j.state + ').');
  const r = await patchJob(id, (x) => { x.state = 'queued'; x.pauseRequested = false; x.checkpoints.push({ at: new Date().toISOString(), step: 'resumed', detail: ctx.userId }); });
  void dispatch(id);
  return r;
}

/** Para pruebas: espera a que el trabajo salga de queued/running. */
export async function waitForJob(id: string, timeoutMs = 5000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const j = await getJob(id);
    if (!j || !['queued', 'running'].includes(j.state) || Date.now() > until) return j;
    await new Promise((r) => setTimeout(r, 20));
  }
}
