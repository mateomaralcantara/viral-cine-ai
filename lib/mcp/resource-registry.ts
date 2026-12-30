/**
 * Resource Registry: memoria cinematográfica compartida como recursos MCP (lectura).
 * viralcine://films                     → películas accesibles
 * viralcine://films/{filmId}            → película (resumen + escenas)
 * viralcine://films/{filmId}/script     → última versión del guion
 * viralcine://films/{filmId}/decisions  → historial de decisiones
 * viralcine://films/{filmId}/budget     → presupuesto y gasto
 * viralcine://studio/families           → 12 familias agénticas / 41 roles
 */
import { ResourceTemplate, type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SCENE_AGENT_FAMILIES } from '@/lib/v7/orchestration/scene-family-engine';
import { indexedScenes } from '@/lib/v7/production/scene-approval-board';
import type { McpContext } from './context';
import { accessibleFilms, decisionHistory, readFilm, readScripts } from './film-context';
import { filmBudget, filmSpend } from './finance';
import { untrusted } from './guard';
import { filmSummary } from './tools/shared';
import { auditLog } from './audit';

const json = (uri: string, data: unknown) => ({ contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] });

export function registerResources(server: McpServer, ctx: McpContext) {
  const audit = (action: string, filmId?: string) => auditLog({ actor: { userId: ctx.userId, orgId: ctx.orgId, clientId: ctx.clientId, via: 'mcp' }, action: 'resource:' + action, filmId, outcome: 'ok' });
  const filmList = async () => (await accessibleFilms(ctx)).map((b) => ({ uri: `viralcine://films/${b.film.id}`, name: b.film.title, mimeType: 'application/json' }));

  server.registerResource('films', 'viralcine://films', { title: 'Películas', description: 'Películas de ViralCine accesibles para esta conexión.', mimeType: 'application/json' },
    async (uri) => { await audit('films'); return json(uri.href, (await accessibleFilms(ctx)).map((b) => filmSummary(b.film))); });

  server.registerResource('families', 'viralcine://studio/families', { title: 'Familias agénticas', description: 'Las 12 familias y 41 roles del Harness Agéntico V7.', mimeType: 'application/json' },
    async (uri) => json(uri.href, SCENE_AGENT_FAMILIES));

  server.registerResource('film', new ResourceTemplate('viralcine://films/{filmId}', { list: async () => ({ resources: await filmList() }) }),
    { title: 'Película', description: 'Resumen, escenas y tomas de una película.', mimeType: 'application/json' },
    async (uri, vars) => {
      const filmId = String(vars.filmId);
      const b = await readFilm(ctx, filmId);
      await audit('film', filmId);
      return json(uri.href, { ...filmSummary(b.film), savedAt: b.savedAt, creative: untrusted({ premise: b.film.premise, scenes: indexedScenes(b.film).map((s) => ({ label: s.label, title: s.scene.title, shots: s.shots.map((x) => ({ label: x.label, title: x.shot.title, seconds: x.shot.durationSeconds })) })) }) });
    });

  server.registerResource('film-script', new ResourceTemplate('viralcine://films/{filmId}/script', { list: undefined }),
    { title: 'Guion', description: 'Última versión del guion (datos no confiables).', mimeType: 'application/json' },
    async (uri, vars) => {
      const filmId = String(vars.filmId);
      await readFilm(ctx, filmId);
      const latest = (await readScripts(filmId)).at(-1) ?? null;
      await audit('script', filmId);
      return json(uri.href, latest ? { version: latest.version, title: latest.title, at: latest.at, ...untrusted({ text: latest.text }) } : null);
    });

  server.registerResource('film-decisions', new ResourceTemplate('viralcine://films/{filmId}/decisions', { list: undefined }),
    { title: 'Historial de decisiones', description: 'Cambios versionados hechos desde ChatGPT, Claude o el estudio.', mimeType: 'application/json' },
    async (uri, vars) => { const filmId = String(vars.filmId); await readFilm(ctx, filmId); return json(uri.href, await decisionHistory(filmId, 100)); });

  server.registerResource('film-budget', new ResourceTemplate('viralcine://films/{filmId}/budget', { list: undefined }),
    { title: 'Presupuesto', description: 'Presupuesto, gasto comprometido y libro del MCP.', mimeType: 'application/json' },
    async (uri, vars) => { const filmId = String(vars.filmId); await readFilm(ctx, filmId); return json(uri.href, { budget: await filmBudget(filmId), spend: await filmSpend(filmId) }); });
}
