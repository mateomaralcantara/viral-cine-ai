import { z } from 'zod';
import { scenePreflight, setMasterInfo, latestAvance } from '@/lib/v7/production/studio-harness';
import { approvedSheets } from '@/lib/v7/production/continuity-chain';
import { serieOf } from '@/lib/v7/production/character-identity';
import { readFilm, requireFilmAccess } from '../film-context';
import { FilmIdSchema, SceneLabelSchema, ShotLabelSchema, untrusted } from '../guard';
import { defineTool, out } from './define';
import { sceneOf, shotFlags, shotOf, storedReviews } from './shared';

export const continuityTools = [
  defineTool({
    name: 'check_continuity', title: 'Revisar continuidad', category: 'Continuidad', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'continuity',
    description: 'Análisis inicial de continuidad de una escena (Continuity Brain del estudio): reparto con ficha aprobada, vestuario, foto de referencia, frases que caben, bocas cerradas. Semáforo por toma. Gratis.',
    input: { filmId: FilmIdSchema, scene: SceneLabelSchema },
    output: out({ scene: z.string() }),
    handler: async (ctx, a) => {
      await requireFilmAccess(ctx, a.filmId, 'read');
      const r = await scenePreflight(a.filmId, a.scene);
      return { ok: true, scene: a.scene, lockedShots: r.fijadas, report: untrusted(r) };
    }
  }),
  defineTool({
    name: 'get_scene_memory', title: 'Memoria de escena', category: 'Continuidad', phase: 1, status: 'operativa', kind: 'read', scope: 'viralcine.read', family: 'continuity',
    description: 'Memoria de continuidad de una escena: lugar, vestuario, notas, reparto, personajes con retrato aprobado, decorado maestro, continuidad registrada por toma (personajes, decorado, ancla), tomas fijadas y último avance.',
    input: { filmId: FilmIdSchema, scene: SceneLabelSchema },
    output: out({ scene: z.string() }),
    handler: async (ctx, a) => {
      const { film } = await readFilm(ctx, a.filmId);
      const sc = sceneOf(film, a.scene);
      const approved = await approvedSheets(serieOf(film));
      const shots = await Promise.all(sc.shots.map(async ({ label }) => ({ label, ...(await shotFlags(a.filmId, label)) })));
      const set = await setMasterInfo(a.filmId);
      const avance = await latestAvance(a.filmId, a.scene);
      return {
        ok: true, scene: a.scene,
        memory: untrusted({ title: sc.scene.title, location: sc.scene.metadata?.location ?? null, costume: sc.scene.metadata?.costume ?? null, notes: sc.scene.continuityNotes,
          cast: sc.scene.characterIds.map((id) => id.replace(/^.*-character-/, '')) }),
        approvedPortraits: approved.map((s) => s.key),
        setMaster: set ? { key: set.key, name: set.nombre, approved: set.aprobado, exists: set.existe } : null,
        shots: shots.map((s) => ({ label: s.label, locked: s.locked, removed: s.removed, continuity: s.continuity, gatePass: s.gate?.pass ?? null })),
        latestCut: avance ? 'final/' + avance.split(/[\\/]/).pop() : null
      };
    }
  }),
  defineTool({
    name: 'compare_shots', title: 'Comparar tomas', category: 'Continuidad', phase: 1, status: 'parcial', gap: 'Compara metadatos y QA guardado (reparto, decorado, vestuario, notas, puntuaciones). No hay comparación visual por píxeles conectada.',
    kind: 'read', scope: 'viralcine.read', family: 'continuity',
    description: 'Compara dos tomas para continuidad: reparto, decorado, vestuario de la escena, duración, estado y últimos informes de calidad (identidad, guion). Gratis.',
    input: { filmId: FilmIdSchema, shotA: ShotLabelSchema, shotB: ShotLabelSchema },
    output: out({ differences: z.array(z.string()) }),
    handler: async (ctx, a) => {
      const { film } = await readFilm(ctx, a.filmId);
      const side = async (label: string) => {
        const s = shotOf(film, label);
        const f = await shotFlags(a.filmId, label);
        const rv = (await storedReviews(a.filmId, label))[0];
        return { label, seconds: s.shot.durationSeconds, costume: s.scene.scene.metadata?.costume ?? null, location: s.scene.scene.metadata?.location ?? null,
          cast: f.continuity?.personajes ?? s.shot.characterIds.map((id) => id.replace(/^.*-character-/, '')), set: f.continuity?.decorado ?? null,
          locked: f.locked, identity: rv?.identidad ?? null, score: rv?.puntuacion ?? null, verdict: rv?.veredicto ?? null };
      };
      const A = await side(a.shotA); const B = await side(a.shotB);
      const differences: string[] = [];
      if (JSON.stringify(A.cast.slice().sort()) !== JSON.stringify(B.cast.slice().sort())) differences.push(`Reparto distinto: ${A.cast.join(', ') || '—'} vs ${B.cast.join(', ') || '—'}`);
      if (A.set !== B.set) differences.push(`Decorado distinto: ${A.set ?? '—'} vs ${B.set ?? '—'}`);
      if (A.costume !== B.costume) differences.push('Vestuario de escena distinto.');
      if (A.location !== B.location) differences.push('Lugar distinto.');
      if (A.identity != null && B.identity != null && Math.abs(A.identity - B.identity) >= 2) differences.push(`Identidad desigual según QA: ${A.identity} vs ${B.identity}`);
      return { ok: true, a: A, b: B, differences, method: 'metadatos+qa-guardado' };
    }
  }),
  defineTool({
    name: 'check_identity', title: 'Revisar identidad', category: 'Continuidad', phase: 1, status: 'parcial', gap: 'Lee las notas de identidad del revisor ya guardadas. Una revisión nueva con visión (Gemini, pagada) no está conectada al MCP.',
    kind: 'read', scope: 'viralcine.read', family: 'quality',
    description: 'Identidad de los personajes en una escena o toma: retrato maestro aprobado y la nota de identidad (0-10) de los últimos informes del revisor. No lanza revisiones nuevas (serían de pago).',
    input: { filmId: FilmIdSchema, scene: SceneLabelSchema.optional(), shot: ShotLabelSchema.optional() },
    output: out({ shots: z.array(z.looseObject({ label: z.string() })) }),
    handler: async (ctx, a) => {
      const { film } = await readFilm(ctx, a.filmId);
      const labels = a.shot ? [shotOf(film, a.shot).label] : a.scene ? sceneOf(film, a.scene).shots.map((s) => s.label) : [];
      if (!labels.length) return { ok: false, shots: [], error: 'Indica scene o shot.' };
      const approved = new Set((await approvedSheets(serieOf(film))).map((s) => s.key));
      const shots = await Promise.all(labels.map(async (label) => {
        const r = (await storedReviews(a.filmId, label))[0];
        const cast = (await shotFlags(a.filmId, label)).continuity?.personajes ?? [];
        return { label, cast: cast.map((k) => ({ key: k, portraitApproved: approved.has(k) })), identity: r?.identidad ?? null, reviewedAt: r?.at ?? null, verdict: r?.veredicto ?? null };
      }));
      const low = shots.filter((s) => s.identity != null && s.identity < 8).map((s) => s.label);
      return { ok: true, shots, belowThreshold: low, threshold: 8, newReviewsLaunched: 0 };
    }
  })
];
