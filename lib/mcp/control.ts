/** Datos y acciones del MCP Control Center (solo con sesión local de administrador del estudio). */
import { listV7FilmBundles } from '@/lib/v7/storage/film-store';
import { readAudit, verifyAuditChain, auditLog } from './audit';
import { listClients, listTokens, mintPersonalToken, revokeConnections } from './auth/oauth';
import { mcpResourceUrl, publicBaseUrl } from './config';
import { decideSpendApproval, readApprovals, readBudgets, readLedger, reconcileUncertain, setFilmBudget } from './finance';
import { executorKinds, listJobs, reconcileJobs } from './jobs';
import { createOrg, createUser, getSettings, listOrgs, listUsers, paidApisUnlockedByEnv, readFilmAcl, setFilmAcl, setUserDisabled, updateSettings, ALL_SCOPES, ROLE_SCOPES, filmAclFor, type McpScope, type Role } from './permissions';
import { signingConfigured } from './signed-url';
import { toolMatrix } from './tool-registry';
import { registerStudioExecutors } from './executors';

const ADMIN = { userId: 'local-admin', role: 'owner' as Role };

export async function controlSnapshot(request: Request) {
  registerStudioExecutors();
  await reconcileJobs().catch(() => undefined);
  const [settings, clients, tokens, users, orgs, audit, jobs, approvals, ledger, budgets, acl, films, chain] = await Promise.all([
    getSettings(), listClients(), listTokens(), listUsers(), listOrgs(), readAudit({ limit: 150 }), listJobs({ limit: 60 }), readApprovals(), readLedger(), readBudgets(), readFilmAcl(), listV7FilmBundles(), verifyAuditChain()
  ]);
  const nowS = Math.floor(Date.now() / 1000);
  const active = tokens.filter((t) => !t.revokedAt && t.expiresAt > nowS);
  const families = new Map<string, { familyId: string; clientId: string; userId: string; scopes: McpScope[]; lastUsedAt?: string; createdAt: string; expiresAt: number }>();
  for (const t of active) {
    const f = families.get(t.familyId);
    if (!f || (t.lastUsedAt ?? '') > (f.lastUsedAt ?? '')) families.set(t.familyId, { familyId: t.familyId, clientId: t.clientId, userId: t.userId, scopes: t.scopes, lastUsedAt: t.lastUsedAt ?? f?.lastUsedAt, createdAt: t.createdAt, expiresAt: Math.max(t.expiresAt, f?.expiresAt ?? 0) });
  }
  const toolCalls = audit.filter((e) => e.action.startsWith('tool:'));
  return {
    server: {
      enabled: settings.enabled, writesBlocked: settings.writesBlocked, paidBlocked: settings.paidBlocked, updatedAt: settings.updatedAt, updatedBy: settings.updatedBy ?? null,
      url: mcpResourceUrl(request), baseUrl: publicBaseUrl(request), publicUrlConfigured: Boolean(process.env.VIRALCINE_MCP_PUBLIC_URL), signingConfigured: signingConfigured(),
      paidUnlockedByEnv: paidApisUnlockedByEnv(), veoScenesEnabled: process.env.V7_VEO_SCENES_ENABLED === 'true', executors: executorKinds(), auditChain: chain
    },
    clients: clients.map((c) => ({ id: c.client_id, name: c.client_name, redirectUris: c.redirect_uris, createdAt: c.created_at, revokedAt: c.revoked_at ?? null, activeConnections: [...families.values()].filter((f) => f.clientId === c.client_id).length })),
    connections: [...families.values()].map((f) => ({ ...f, clientName: clients.find((c) => c.client_id === f.clientId)?.client_name ?? f.clientId, user: users.find((u) => u.id === f.userId)?.username ?? f.userId, expiresAt: new Date(f.expiresAt * 1000).toISOString() })),
    users: users.map(({ passHash: _x, ...u }) => u), orgs, roles: ROLE_SCOPES, scopes: ALL_SCOPES,
    tools: toolMatrix(),
    calls: toolCalls.slice(0, 80).map((e) => ({ at: e.at, action: e.action.replace(/^tool:/, ''), outcome: e.outcome, filmId: e.filmId ?? null, user: users.find((u) => u.id === e.actor.userId)?.username ?? e.actor.userId ?? null, client: clients.find((c) => c.client_id === e.actor.clientId)?.client_name ?? null, ms: e.durationMs ?? null, error: (e.detail?.error as string | undefined) ?? null })),
    errors: audit.filter((e) => e.outcome === 'error' || e.outcome === 'denied' || e.outcome === 'blocked').slice(0, 40).map((e) => ({ at: e.at, action: e.action, outcome: e.outcome, error: (e.detail?.error as string | undefined) ?? null })),
    jobs: jobs.map((j) => ({ id: j.id, kind: j.kind, filmId: j.filmId, target: j.target, state: j.state, paid: j.paid, attempts: j.attempts, createdAt: j.createdAt, updatedAt: j.updatedAt, error: j.error ?? null })),
    approvals: approvals.slice(-60).reverse(),
    ledger: ledger.slice(-60).reverse(),
    spend: { reserved: sum(ledger, 'reserved'), committed: sum(ledger, 'committed'), uncertain: sum(ledger, 'uncertain'), released: sum(ledger, 'released') },
    films: films.map((b) => ({ id: b.film.id, title: b.film.title, orgId: acl[b.film.id]?.orgId ?? 'estudio', budgetUsd: budgets[b.film.id]?.capUsd ?? b.film.budgetUsd }))
  };
}
const sum = (ledger: Awaited<ReturnType<typeof readLedger>>, state: string) => Math.round(ledger.filter((e) => e.state === state).reduce((n, e) => n + e.amountUsd, 0) * 100) / 100;

export async function controlAction(request: Request, body: Record<string, unknown>) {
  const action = String(body.action ?? '');
  const audit = (detail: Record<string, unknown>, filmId?: string) => auditLog({ actor: { userId: ADMIN.userId, via: 'control-center' }, action: 'control:' + action, filmId, outcome: 'ok', detail });
  switch (action) {
    case 'settings': {
      const patch: Record<string, boolean> = {};
      for (const k of ['enabled', 'writesBlocked', 'paidBlocked'] as const) if (typeof body[k] === 'boolean') patch[k] = body[k] as boolean;
      const r = await updateSettings(patch, ADMIN.userId); await audit(patch); return r;
    }
    case 'createUser': {
      const r = await createUser({ username: String(body.username ?? ''), password: String(body.password ?? ''), displayName: String(body.displayName ?? '') || undefined, role: String(body.role ?? 'observador') as Role, orgId: String(body.orgId ?? '') || undefined });
      await audit({ username: r.username, role: r.role, orgId: r.orgId }); return r;
    }
    case 'disableUser': { await setUserDisabled(String(body.userId), body.disabled !== false); await revokeConnections({ userId: String(body.userId) }); await audit({ userId: body.userId }); return { ok: true }; }
    case 'createOrg': { const r = await createOrg(String(body.name ?? '')); await audit({ org: r.id }); return r; }
    case 'revoke': {
      const n = await revokeConnections({ familyId: (body.familyId as string) || undefined, clientId: (body.clientId as string) || undefined, userId: (body.userId as string) || undefined });
      await audit({ familyId: body.familyId, clientId: body.clientId, userId: body.userId, revoked: n }); return { revoked: n };
    }
    case 'decideApproval': {
      const r = await decideSpendApproval(String(body.approvalId), body.decision === 'approved' ? 'approved' : 'denied', ADMIN);
      await audit({ approvalId: r.id, decision: r.status, usd: r.estimatedUsd, target: r.target }, r.filmId); return r;
    }
    case 'reconcile': { const r = await reconcileUncertain(String(body.ledgerId), body.charged === true, ADMIN.userId); await audit({ ledgerId: r.id, state: r.state }, r.filmId); return r; }
    case 'setBudget': { const r = await setFilmBudget(String(body.filmId), Number(body.capUsd), ADMIN.userId); await audit({ capUsd: r.capUsd }, String(body.filmId)); return r; }
    case 'shareFilm': {
      const filmId = String(body.filmId); const current = await filmAclFor(filmId);
      const r = await setFilmAcl(filmId, { ...current, orgId: String(body.orgId ?? current.orgId) }); await audit({ orgId: r.orgId }, filmId); return r;
    }
    case 'mintToken': {
      const users = await listUsers();
      const user = users.find((u) => u.id === body.userId);
      if (!user || user.disabled) throw new Error('Usuario no válido.');
      const asked = (Array.isArray(body.scopes) ? body.scopes : ['viralcine.read']).map(String).filter((s): s is McpScope => (ALL_SCOPES as string[]).includes(s));
      const scopes = asked.filter((s) => ROLE_SCOPES[user.role].includes(s));
      if (!scopes.length) throw new Error('Ningún scope permitido para ese rol.');
      const r = await mintPersonalToken({ userId: user.id, orgId: user.orgId, scopes, films: null, resource: mcpResourceUrl(request), label: String(body.label ?? user.username), days: Number(body.days ?? 30) });
      await audit({ userId: user.id, scopes, expiresAt: r.expiresAt }); return r;
    }
    default: throw new Error('Acción desconocida.');
  }
}
