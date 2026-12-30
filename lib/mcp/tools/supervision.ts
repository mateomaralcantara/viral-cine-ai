import { z } from 'zod';
import { getJob, listJobs, pauseJob, reconcileJobs, resumeJob } from '../jobs';
import { readAudit } from '../audit';
import { readLedger } from '../finance';
import { accessibleFilms, requireFilmAccess } from '../film-context';
import { FilmIdSchema } from '../guard';
import { notFound } from '../errors';
import { defineTool, out } from './define';

const JobId = z.string().regex(/^job_[0-9a-f-]{36}$/, 'jobId inválido.');
const publicJob = (j: NonNullable<Awaited<ReturnType<typeof getJob>>>) => ({
  jobId: j.id, kind: j.kind, filmId: j.filmId, target: j.target, state: j.state, paid: j.paid, attempts: j.attempts, maxAttempts: j.maxAttempts,
  createdAt: j.createdAt, updatedAt: j.updatedAt, finishedAt: j.finishedAt ?? null, error: j.error ?? null,
  checkpoints: j.checkpoints.slice(-10), result: j.result ? { ...j.result, pid: undefined } : null
});

export const supervisionTools = [
  defineTool({
    name: 'get_job_status', title: 'Estado de trabajo', category: 'Supervisión', phase: 3, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'director',
    description: 'Estado de un trabajo (jobId) o de los últimos trabajos de una película: estado, intentos, checkpoints y resultado. Reconcilia antes de responder (procesos terminados, leases vencidos).',
    input: { jobId: JobId.optional(), filmId: FilmIdSchema.optional(), limit: z.number().int().min(1).max(50).default(10) },
    output: out({ jobs: z.array(z.looseObject({ jobId: z.string(), state: z.string() })) }),
    handler: async (ctx, a) => {
      await reconcileJobs();
      if (a.jobId) {
        const j = await getJob(a.jobId);
        if (!j || j.orgId !== ctx.orgId) throw notFound('Trabajo no encontrado.');
        await requireFilmAccess(ctx, j.filmId, 'read');
        return { ok: true, jobs: [publicJob(j)] };
      }
      if (a.filmId) await requireFilmAccess(ctx, a.filmId, 'read');
      const allowed = new Set((await accessibleFilms(ctx)).map((b) => b.film.id));
      const jobs = (await listJobs({ orgId: ctx.orgId, filmId: a.filmId, limit: 200 })).filter((j) => allowed.has(j.filmId)).slice(0, a.limit);
      return { ok: true, jobs: jobs.map(publicJob) };
    }
  }),
  defineTool({
    name: 'pause_job', title: 'Pausar trabajo', category: 'Supervisión', phase: 3, status: 'parcial', gap: 'Pausa trabajos en cola y pide pausa a los internos. Los procesos externos del harness y las operaciones pagadas en curso no se interrumpen (por seguridad).',
    kind: 'job', scope: 'viralcine.jobs', family: 'director',
    description: 'Pausa un trabajo en cola (o pide pausa a uno interno en marcha). No interrumpe procesos externos ni operaciones pagadas ya enviadas.',
    input: { jobId: JobId },
    output: out({ state: z.string() }),
    handler: async (ctx, a) => {
      const j = await getJob(a.jobId);
      if (!j || j.orgId !== ctx.orgId) throw notFound('Trabajo no encontrado.');
      await requireFilmAccess(ctx, j.filmId, 'write');
      const r = await pauseJob(ctx, a.jobId);
      return { ok: true, jobId: a.jobId, state: r?.state ?? 'desconocido', pauseRequested: r?.pauseRequested ?? false };
    }
  }),
  defineTool({
    name: 'resume_job', title: 'Reanudar trabajo', category: 'Supervisión', phase: 3, status: 'operativa', kind: 'job', scope: 'viralcine.jobs', family: 'director',
    description: 'Reanuda un trabajo en pausa. Un trabajo con cobro incierto (blocked-unknown) NO se reanuda: lo concilia una persona en el Control Center.',
    input: { jobId: JobId },
    output: out({ state: z.string() }),
    handler: async (ctx, a) => {
      const j = await getJob(a.jobId);
      if (!j || j.orgId !== ctx.orgId) throw notFound('Trabajo no encontrado.');
      await requireFilmAccess(ctx, j.filmId, 'write');
      const r = await resumeJob(ctx, a.jobId);
      return { ok: true, jobId: a.jobId, state: r?.state ?? 'queued' };
    }
  }),
  defineTool({
    name: 'get_incidents', title: 'Ver incidentes', category: 'Supervisión', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'repair',
    description: 'Incidentes abiertos: trabajos fallidos, cobros inciertos por conciliar, gasto incierto en el libro y llamadas MCP con error o denegadas (de tu organización).',
    input: { filmId: FilmIdSchema.optional(), limit: z.number().int().min(1).max(100).default(30) },
    output: out({ incidents: z.array(z.looseObject({ kind: z.string() })) }),
    handler: async (ctx, a) => {
      if (a.filmId) await requireFilmAccess(ctx, a.filmId, 'read');
      await reconcileJobs();
      const allowed = new Set((await accessibleFilms(ctx)).map((b) => b.film.id));
      const inScope = (filmId?: string) => !!filmId && allowed.has(filmId) && (!a.filmId || filmId === a.filmId);
      const incidents: Array<Record<string, unknown>> = [];
      for (const j of await listJobs({ orgId: ctx.orgId, limit: 500 })) {
        if (!inScope(j.filmId)) continue;
        if (j.state === 'failed' || j.state === 'blocked-unknown') incidents.push({ kind: j.state === 'blocked-unknown' ? 'cobro-incierto' : 'trabajo-fallido', jobId: j.id, filmId: j.filmId, target: j.target, at: j.updatedAt, detail: j.error ?? '' });
      }
      for (const e of await readLedger()) if (e.state === 'uncertain' && e.orgId === ctx.orgId && inScope(e.filmId)) incidents.push({ kind: 'gasto-incierto', ledgerId: e.id, filmId: e.filmId, target: e.target, amountUsd: e.amountUsd, at: e.updatedAt });
      for (const e of await readAudit({ orgId: ctx.orgId, limit: 300 })) if ((e.outcome === 'error' || e.outcome === 'denied') && (!e.filmId || inScope(e.filmId))) incidents.push({ kind: 'llamada-' + e.outcome, action: e.action, filmId: e.filmId ?? null, at: e.at, detail: e.detail?.error ?? '' });
      return { ok: true, incidents: incidents.slice(0, a.limit), total: incidents.length };
    }
  })
];
