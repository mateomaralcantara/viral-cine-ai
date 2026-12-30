/**
 * Agent Bridge (ejecución): conecta el Job Dispatcher con las capacidades REALES del estudio V7.
 * No duplica lógica cinematográfica: llama a studio-harness y scene-veo-engine tal cual.
 * Solo se registran capacidades que existen y funcionan hoy; el resto se reporta como pendiente.
 */
import { harnessJob, startHarnessJob, type HarnessJobKind } from '@/lib/v7/production/studio-harness';
import { authorizationPhrase, estimateShotUsd, latestPromptRevision, readShotRecord, submitSceneShot, veoSceneRate } from '@/lib/v7/production/scene-veo-engine';
import { registerExecutor, type Job, type JobOutcome } from './jobs';

/** Trabajos del harness que NO gastan: montaje con ffmpeg y revisión/reparación local de archivos. */
export const FREE_HARNESS: HarnessJobKind[] = ['montar', 'montar-episodio', 'revisar-archivos'];

function harnessScene(job: Job) {
  return job.kind === 'harness:montar' ? job.target : 'EPISODIO';
}

async function pollHarness(job: Job): Promise<JobOutcome | null> {
  const scene = harnessScene(job);
  const state = await harnessJob(job.filmId, scene);
  const startedPid = Number(job.result?.pid ?? 0);
  if (!state || state.pid !== startedPid) return { state: 'failed', error: 'No se encuentra el proceso del harness (otro trabajo lo reemplazó o se borró su registro).', retryable: false };
  if (state.running) return { state: 'running', result: job.result ?? {} };
  const tail = state.log.split('\n').slice(-12).join('\n');
  // El harness no expone el código de salida; se juzga por su registro (los scripts imprimen «Error»/«✗» al fallar).
  const failed = /(^|\n)\s*(Error|✗|FALLÓ|failed)/i.test(tail);
  return failed ? { state: 'failed', error: 'El harness terminó con error: ' + tail.slice(-300), retryable: false }
    : { state: 'completed', result: { ...(job.result ?? {}), logTail: tail.slice(-800) } };
}

let registered = false;
export function registerStudioExecutors() {
  if (registered) return;
  registered = true;
  for (const kind of FREE_HARNESS) {
    registerExecutor('harness:' + kind, {
      paid: false,
      async run(job, report) {
        const scene = harnessScene(job);
        await report.checkpoint('harness-start', kind + ' ' + scene);
        const started = await startHarnessJob(job.filmId, scene, kind);
        return { state: 'running', result: { harness: kind, scene, pid: started.pid, startedAt: started.startedAt } };
      },
      poll: pollHarness
    });
  }

  registerExecutor('veo:submit-shot', {
    paid: true,
    async run(job, report) {
      const shotId = job.target;
      const rate = veoSceneRate();
      if (rate === null) return { state: 'failed', error: 'Tarifa de Veo sin verificar (V7_VEO_USD_PER_SECOND).', retryable: false };
      const revision = await latestPromptRevision(job.filmId, shotId);
      if (!revision) return { state: 'failed', error: 'La toma no tiene versión de prompt: usa direct_shot primero.', retryable: false };
      const seconds = Number(job.params.editSeconds);
      const usd = estimateShotUsd(seconds, rate);
      const before = await readShotRecord(job.filmId, shotId).catch(() => null);
      await report.checkpoint('provider-submit', `Veo ${shotId} US$${usd}`);
      try {
        const result = await submitSceneShot(job.filmId, shotId, { revisionId: revision.revisionId, authorization: authorizationPhrase(shotId, usd), redo: job.params.redo === true });
        return { state: 'completed', result: { submitted: true, shotId, revisionId: revision.revisionId, provider: 'google-veo', status: (result as { status?: string })?.status ?? 'submitted' } };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        const after = await readShotRecord(job.filmId, shotId).catch(() => null);
        const touched = JSON.stringify(after) !== JSON.stringify(before);
        // Si el registro del proveedor cambió, el envío pudo llegar a Google: cobro incierto.
        return touched ? { state: 'blocked-unknown', error: msg } : { state: 'failed', error: msg, retryable: false };
      }
    }
  });
}
