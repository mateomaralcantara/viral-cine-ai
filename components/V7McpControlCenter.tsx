'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Ban, Check, CircleDollarSign, Copy, KeyRound, Lock, Plug, Power, RefreshCw, ShieldAlert, ShieldCheck, Users, Wrench, X } from 'lucide-react';
import { ensureLocalStudioSession } from '@/lib/v7/security/local-studio-client';

type Tool = { name: string; title: string; category: string; phase: number; status: 'operativa' | 'parcial' | 'pendiente'; gap: string | null; kind: string; scope: string; family: string };
type Snapshot = {
  server: { enabled: boolean; writesBlocked: boolean; paidBlocked: boolean; updatedAt: string; updatedBy: string | null; url: string; baseUrl: string; publicUrlConfigured: boolean; signingConfigured: boolean; paidUnlockedByEnv: boolean; veoScenesEnabled: boolean; executors: string[]; auditChain: { valid: boolean; entries: number; brokenAt: number | null } };
  clients: Array<{ id: string; name: string; redirectUris: string[]; createdAt: string; revokedAt: string | null; activeConnections: number }>;
  connections: Array<{ familyId: string; clientId: string; clientName: string; user: string; scopes: string[]; lastUsedAt?: string; createdAt: string; expiresAt: string }>;
  users: Array<{ id: string; username: string; displayName: string; role: string; orgId: string; disabled?: boolean; createdAt: string }>;
  orgs: Array<{ id: string; name: string }>;
  roles: Record<string, string[]>; scopes: string[];
  tools: Tool[];
  calls: Array<{ at: string; action: string; outcome: string; filmId: string | null; user: string | null; client: string | null; ms: number | null; error: string | null }>;
  errors: Array<{ at: string; action: string; outcome: string; error: string | null }>;
  jobs: Array<{ id: string; kind: string; filmId: string; target: string; state: string; paid: boolean; attempts: number; createdAt: string; updatedAt: string; error: string | null }>;
  approvals: Array<{ id: string; filmId: string; tool: string; target: string; estimatedUsd: number; reason: string; status: string; requestedAt: string; requestedBy: string; expiresAt: string }>;
  ledger: Array<{ id: string; filmId: string; tool: string; target: string; amountUsd: number; state: string; updatedAt: string; note?: string }>;
  spend: { reserved: number; committed: number; uncertain: number; released: number };
  films: Array<{ id: string; title: string; orgId: string; budgetUsd: number }>;
};

const STATUS_STYLE = { operativa: 'bg-emerald-400/15 text-emerald-300 border-emerald-400/30', parcial: 'bg-amber-400/15 text-amber-200 border-amber-400/30', pendiente: 'bg-slate-500/15 text-slate-300 border-slate-400/30' } as const;
const OUTCOME_STYLE: Record<string, string> = { ok: 'text-emerald-300', denied: 'text-red-300', error: 'text-red-300', blocked: 'text-amber-200', pending: 'text-sky-300' };
const JOB_STYLE: Record<string, string> = { completed: 'text-emerald-300', running: 'text-sky-300', queued: 'text-slate-300', paused: 'text-amber-200', failed: 'text-red-300', 'blocked-unknown': 'text-red-400 font-black', cancelled: 'text-slate-500' };
const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('es-DO', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const usd = (n: number) => 'US$' + n.toFixed(2);

function Panel({ title, icon, children, right }: { title: string; icon: React.ReactNode; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="panel rounded-3xl p-5">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-black uppercase tracking-[.18em] text-slate-200">{icon}{title}</h2>
        {right}
      </header>
      {children}
    </section>
  );
}

function Switch({ on, label, hint, danger, onToggle, busy }: { on: boolean; label: string; hint: string; danger?: boolean; onToggle: () => void; busy: boolean }) {
  return (
    <button type="button" disabled={busy} onClick={onToggle}
      className={`flex w-full items-center justify-between gap-4 rounded-2xl border px-4 py-3 text-left transition ${on ? (danger ? 'border-red-400/40 bg-red-500/10' : 'border-emerald-400/30 bg-emerald-500/[.07]') : 'border-slate-500/20 bg-slate-900/40'}`}>
      <span><span className="block font-black">{label}</span><span className="block text-xs text-slate-400">{hint}</span></span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? (danger ? 'bg-red-500' : 'bg-emerald-500') : 'bg-slate-600'}`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition ${on ? 'left-6' : 'left-1'}`} />
      </span>
    </button>
  );
}

export default function V7McpControlCenter() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState<'todas' | Tool['status']>('todas');
  const [newUser, setNewUser] = useState({ username: '', password: '', role: 'director', orgId: 'estudio' });
  const [minted, setMinted] = useState<{ token: string; expiresAt: string } | null>(null);
  const [budgetDraft, setBudgetDraft] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      await ensureLocalStudioSession();
      const r = await fetch('/api/v7/mcp/control', { cache: 'no-store', credentials: 'same-origin' });
      const d = await r.json() as { ok: boolean; error?: string } & Snapshot;
      if (!d.ok) throw new Error(d.error || 'No se pudo leer el estado.');
      setData(d); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 5000); return () => clearInterval(t); }, [load]);

  const act = useCallback(async (key: string, body: Record<string, unknown>, ok?: string) => {
    setBusy(key); setNotice('');
    try {
      const r = await fetch('/api/v7/mcp/control', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json() as { ok: boolean; error?: string; result?: unknown };
      if (!d.ok) throw new Error(d.error || 'Acción rechazada.');
      if (ok) setNotice(ok);
      await load();
      return d.result;
    } catch (e) { setNotice('✗ ' + (e instanceof Error ? e.message : String(e))); return null; } finally { setBusy(''); }
  }, [load]);

  const counts = useMemo(() => {
    const t = data?.tools ?? [];
    return { operativa: t.filter((x) => x.status === 'operativa').length, parcial: t.filter((x) => x.status === 'parcial').length, pendiente: t.filter((x) => x.status === 'pendiente').length };
  }, [data]);
  const categories = useMemo(() => [...new Set((data?.tools ?? []).map((t) => t.category))], [data]);
  const pending = (data?.approvals ?? []).filter((a) => a.status === 'pending');
  const uncertain = (data?.ledger ?? []).filter((e) => e.state === 'uncertain');

  if (!data) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-16">
        <div className="panel rounded-3xl p-8">
          <p className="text-xs font-black uppercase tracking-[.24em] text-violet-300">ViralCine · MCP Control Center</p>
          <p className="mt-4 text-slate-300">{error || 'Cargando…'}</p>
        </div>
      </main>
    );
  }
  const s = data.server;
  const live = s.enabled ? (s.writesBlocked ? 'Solo lectura' : 'En servicio') : 'Apagado';

  return (
    <main className="mx-auto min-h-screen max-w-[1500px] px-4 py-6 md:px-8">
      <header className="panel relative overflow-hidden rounded-3xl p-6 md:p-8">
        <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-violet-600/20 blur-3xl" />
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <div className="flex items-center gap-3 text-violet-300"><Plug className="h-6 w-6" /><span className="text-xs font-black uppercase tracking-[.24em]">ViralCine · MCP Control Center</span></div>
            <h1 className="mt-3 text-3xl font-black md:text-5xl">La sala de control de tus agentes</h1>
            <p className="mt-3 max-w-3xl leading-7 text-slate-400">ChatGPT, Claude y cualquier cliente MCP dirigen ViralCine desde aquí. Tú decides quién entra, qué puede tocar y cada dólar que se gasta.</p>
          </div>
          <div className="min-w-[280px] space-y-2">
            <div className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm font-black ${s.enabled ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300' : 'border-red-400/30 bg-red-500/10 text-red-300'}`}>
              <span className={`h-2.5 w-2.5 rounded-full ${s.enabled ? 'animate-pulse bg-emerald-400' : 'bg-red-400'}`} />{live}
            </div>
            <div className="rounded-2xl border border-slate-500/20 bg-slate-950/50 px-4 py-3">
              <p className="text-[11px] font-black uppercase tracking-[.18em] text-slate-400">URL de conexión</p>
              <div className="mt-1 flex items-center gap-2"><code className="truncate text-sm text-sky-200">{s.url}</code>
                <button type="button" className="rounded-lg p-1 text-slate-300 hover:bg-white/10" title="Copiar" onClick={() => void navigator.clipboard.writeText(s.url).then(() => setNotice('URL copiada.'))}><Copy className="h-4 w-4" /></button></div>
              {!s.publicUrlConfigured && <p className="mt-1 text-xs text-amber-200">Para ChatGPT/Claude necesitas HTTPS público: define VIRALCINE_MCP_PUBLIC_URL (túnel).</p>}
            </div>
          </div>
        </div>
        {notice && <p className="mt-4 rounded-xl bg-white/5 px-4 py-2 text-sm text-slate-200">{notice}</p>}
        {error && <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-2 text-sm text-red-200">{error}</p>}
      </header>

      <section className="mt-6 grid gap-6 lg:grid-cols-[1fr_1fr_1fr]">
        <Panel title="Interruptores" icon={<Power className="h-4 w-4 text-violet-300" />}>
          <div className="space-y-3">
            <Switch on={s.enabled} label="Servidor MCP" hint="Apagado, /mcp responde 503 a todos." busy={busy === 'enabled'} onToggle={() => void act('enabled', { action: 'settings', enabled: !s.enabled })} />
            <Switch on={s.writesBlocked} danger label="Bloquear escritura" hint="Nadie cambia guiones, personajes, planes ni lanza trabajos." busy={busy === 'writes'} onToggle={() => void act('writes', { action: 'settings', writesBlocked: !s.writesBlocked })} />
            <Switch on={s.paidBlocked} danger label="Bloquear generación pagada" hint="Ningún render de pago, aunque haya autorización." busy={busy === 'paid'} onToggle={() => void act('paid', { action: 'settings', paidBlocked: !s.paidBlocked })} />
          </div>
          <ul className="mt-4 space-y-1 text-xs text-slate-400">
            <li>{s.paidUnlockedByEnv ? '⚠️ LOCK-PAID-APIS abierto en .env.local' : '🔒 LOCK-PAID-APIS cerrado en .env.local'}</li>
            <li>{s.veoScenesEnabled ? '⚠️ V7_VEO_SCENES_ENABLED=true' : '🔒 Veo de escenas apagado'}</li>
            <li>{s.signingConfigured ? '✓ URLs firmadas activas' : '· URLs firmadas sin clave (VIRALCINE_MCP_SIGNING_SECRET)'}</li>
            <li>{s.auditChain.valid ? `✓ Auditoría íntegra (${s.auditChain.entries} entradas)` : `✗ Auditoría manipulada en la línea ${s.auditChain.brokenAt}`}</li>
          </ul>
        </Panel>

        <Panel title="Autorizaciones de gasto" icon={<CircleDollarSign className="h-4 w-4 text-amber-300" />} right={<span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-xs font-black text-amber-200">{pending.length}</span>}>
          {pending.length === 0 && <p className="text-sm text-slate-400">Nada pendiente. Los agentes piden permiso aquí antes de cualquier gasto.</p>}
          <ul className="space-y-3">
            {pending.map((a) => (
              <li key={a.id} className="rounded-2xl border border-amber-400/25 bg-amber-500/[.06] p-3">
                <p className="font-black">{a.tool.replace('generate_', 'Generar ')} · {a.target} · <span className="text-amber-200">{usd(a.estimatedUsd)}</span></p>
                <p className="text-xs text-slate-400">{a.filmId} · {fmt(a.requestedAt)}</p>
                <p className="mt-1 text-sm text-slate-300">«{a.reason}»</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" className="button-primary !py-1.5 text-sm" disabled={!!busy} onClick={() => void act('ap' + a.id, { action: 'decideApproval', approvalId: a.id, decision: 'approved' }, 'Gasto aprobado (un solo uso).')}><Check className="h-4 w-4" />Aprobar</button>
                  <button type="button" className="rounded-xl bg-white/10 px-3 py-1.5 text-sm font-bold" disabled={!!busy} onClick={() => void act('dn' + a.id, { action: 'decideApproval', approvalId: a.id, decision: 'denied' }, 'Gasto denegado.')}><X className="mr-1 inline h-4 w-4" />Denegar</button>
                </div>
              </li>
            ))}
          </ul>
          {uncertain.length > 0 && (
            <div className="mt-4 rounded-2xl border border-red-400/30 bg-red-500/[.07] p-3">
              <p className="flex items-center gap-2 text-sm font-black text-red-200"><ShieldAlert className="h-4 w-4" />Cobros inciertos por conciliar</p>
              {uncertain.map((e) => (
                <div key={e.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>{e.target} · {usd(e.amountUsd)}</span>
                  <span className="flex gap-2">
                    <button type="button" className="rounded-lg bg-red-500/20 px-2 py-1 text-xs font-bold" onClick={() => void act('rc' + e.id, { action: 'reconcile', ledgerId: e.id, charged: true }, 'Marcado como cobrado.')}>Sí se cobró</button>
                    <button type="button" className="rounded-lg bg-white/10 px-2 py-1 text-xs font-bold" onClick={() => void act('rn' + e.id, { action: 'reconcile', ledgerId: e.id, charged: false }, 'Marcado como no cobrado.')}>No se cobró</button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Consumo y gastos" icon={<Activity className="h-4 w-4 text-sky-300" />}>
          <div className="grid grid-cols-2 gap-3">
            {([['Confirmado', data.spend.committed, 'text-slate-100'], ['Reservado', data.spend.reserved, 'text-sky-200'], ['Incierto', data.spend.uncertain, 'text-red-300'], ['Liberado', data.spend.released, 'text-slate-400']] as const).map(([k, v, c]) => (
              <div key={k} className="rounded-2xl bg-slate-950/50 p-3"><p className="text-[11px] uppercase tracking-widest text-slate-400">{k}</p><p className={`text-xl font-black ${c}`}>{usd(v)}</p></div>
            ))}
          </div>
          <p className="mt-4 text-[11px] font-black uppercase tracking-[.18em] text-slate-400">Presupuesto por película</p>
          <ul className="mt-2 max-h-48 space-y-2 overflow-auto pr-1">
            {data.films.map((f) => (
              <li key={f.id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate" title={f.id}>{f.title}</span>
                <input className="field !w-24 !py-1 text-right" inputMode="decimal" value={budgetDraft[f.id] ?? String(f.budgetUsd)} onChange={(e) => setBudgetDraft({ ...budgetDraft, [f.id]: e.target.value })} />
                <button type="button" className="rounded-lg bg-white/10 px-2 py-1 text-xs font-bold" onClick={() => void act('b' + f.id, { action: 'setBudget', filmId: f.id, capUsd: Number(budgetDraft[f.id] ?? f.budgetUsd) }, 'Presupuesto guardado.')}>Fijar</button>
              </li>
            ))}
          </ul>
        </Panel>
      </section>

      <section className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title="Clientes y conexiones" icon={<KeyRound className="h-4 w-4 text-violet-300" />}>
          {data.connections.length === 0 && <p className="text-sm text-slate-400">Sin conexiones activas. Añade la URL de conexión en ChatGPT (Conectores) o Claude (Conectores personalizados).</p>}
          <ul className="space-y-2">
            {data.connections.map((c) => (
              <li key={c.familyId} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-950/50 px-3 py-2 text-sm">
                <span><b>{c.clientName}</b> · {c.user}<span className="block text-xs text-slate-400">{c.scopes.join(' · ')} · último uso {fmt(c.lastUsedAt)}</span></span>
                <button type="button" className="rounded-lg bg-red-500/15 px-2 py-1 text-xs font-bold text-red-200" onClick={() => void act('rv' + c.familyId, { action: 'revoke', familyId: c.familyId }, 'Conexión revocada.')}><Ban className="mr-1 inline h-3.5 w-3.5" />Revocar</button>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[11px] font-black uppercase tracking-[.18em] text-slate-400">Clientes registrados</p>
          <ul className="mt-2 space-y-1 text-sm">
            {data.clients.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2">
                <span className={c.revokedAt ? 'text-slate-500 line-through' : ''}>{c.name} <span className="text-xs text-slate-500">({c.activeConnections})</span></span>
                {!c.revokedAt && <button type="button" className="text-xs font-bold text-red-300" onClick={() => void act('rc' + c.id, { action: 'revoke', clientId: c.id }, 'Cliente revocado.')}>Revocar cliente</button>}
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Usuarios y permisos" icon={<Users className="h-4 w-4 text-violet-300" />}>
          <div className="overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400"><tr><th className="py-1">Rol</th>{data.scopes.map((sc) => <th key={sc} className="py-1">{sc.replace('viralcine.', '')}</th>)}</tr></thead>
              <tbody>{Object.entries(data.roles).map(([role, scs]) => (<tr key={role} className="border-t border-white/5"><td className="py-1 font-bold">{role}</td>{data.scopes.map((sc) => <td key={sc}>{scs.includes(sc) ? '●' : '·'}</td>)}</tr>))}</tbody>
            </table>
          </div>
          <ul className="mt-3 space-y-1 text-sm">
            {data.users.map((u) => (
              <li key={u.id} className="flex items-center justify-between gap-2">
                <span className={u.disabled ? 'text-slate-500 line-through' : ''}><b>{u.username}</b> · {u.role} · {data.orgs.find((o) => o.id === u.orgId)?.name ?? u.orgId}</span>
                <span className="flex gap-2">
                  <button type="button" className="text-xs font-bold text-sky-300" onClick={async () => { const r = await act('mt' + u.id, { action: 'mintToken', userId: u.id, scopes: data.roles[u.role], days: 30, label: u.username }) as { token: string; expiresAt: string } | null; if (r) setMinted(r); }}>Token</button>
                  {!u.disabled && <button type="button" className="text-xs font-bold text-red-300" onClick={() => void act('du' + u.id, { action: 'disableUser', userId: u.id }, 'Usuario desactivado y sus conexiones revocadas.')}>Desactivar</button>}
                </span>
              </li>
            ))}
          </ul>
          {minted && <div className="mt-3 rounded-2xl border border-sky-400/30 bg-sky-500/[.07] p-3 text-xs"><p className="font-black text-sky-200">Token personal (cópialo ahora, no se vuelve a mostrar):</p><code className="mt-1 block break-all">{minted.token}</code><p className="mt-1 text-slate-400">Caduca {fmt(minted.expiresAt)}. Úsalo como «Authorization: Bearer …» en MCP Inspector.</p><button type="button" className="mt-2 font-bold" onClick={() => setMinted(null)}>Ocultar</button></div>}
          <form className="mt-4 grid grid-cols-2 gap-2" onSubmit={(e) => { e.preventDefault(); void act('cu', { action: 'createUser', ...newUser }, 'Usuario creado.').then((r) => r && setNewUser({ ...newUser, username: '', password: '' })); }}>
            <input className="field !py-2 text-sm" placeholder="usuario" value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} />
            <input className="field !py-2 text-sm" type="password" placeholder="contraseña (10+)" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} />
            <select className="field !py-2 text-sm" value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>{Object.keys(data.roles).map((r) => <option key={r}>{r}</option>)}</select>
            <select className="field !py-2 text-sm" value={newUser.orgId} onChange={(e) => setNewUser({ ...newUser, orgId: e.target.value })}>{data.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
            <button type="submit" className="button-primary col-span-2 !py-2 text-sm" disabled={busy === 'cu'}>Crear usuario</button>
          </form>
        </Panel>
      </section>

      <section className="mt-6">
        <Panel title="Herramientas disponibles" icon={<Wrench className="h-4 w-4 text-violet-300" />}
          right={<div className="flex gap-1 text-xs">{(['todas', 'operativa', 'parcial', 'pendiente'] as const).map((f) => (
            <button key={f} type="button" onClick={() => setFilter(f)} className={`rounded-full px-3 py-1 font-bold ${filter === f ? 'bg-violet-500/30 text-white' : 'bg-white/5 text-slate-400'}`}>{f}{f !== 'todas' ? ` ${counts[f]}` : ''}</button>))}</div>}>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
            {categories.map((cat) => (
              <div key={cat} className="rounded-2xl bg-slate-950/40 p-3">
                <p className="mb-2 text-[11px] font-black uppercase tracking-[.18em] text-slate-400">{cat}</p>
                <ul className="space-y-1.5">
                  {data.tools.filter((t) => t.category === cat && (filter === 'todas' || t.status === filter)).map((t) => (
                    <li key={t.name} title={t.gap ?? t.title} className="text-xs">
                      <span className={`mr-1 inline-block rounded-md border px-1.5 py-0.5 font-bold ${STATUS_STYLE[t.status]}`}>{t.status}</span>
                      <code className="text-slate-200">{t.name}</code>
                      {t.kind === 'paid' && <Lock className="ml-1 inline h-3 w-3 text-amber-300" />}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
      </section>

      <section className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title="Historial de llamadas" icon={<Activity className="h-4 w-4 text-sky-300" />} right={<button type="button" onClick={() => void load()} className="rounded-lg p-1 hover:bg-white/10"><RefreshCw className="h-4 w-4" /></button>}>
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#0b0f1d] text-slate-400"><tr><th className="py-1">Hora</th><th>Herramienta</th><th>Quién</th><th>Película</th><th>Resultado</th></tr></thead>
              <tbody>{data.calls.map((c, i) => (
                <tr key={i} className="border-t border-white/5" title={c.error ?? ''}><td className="py-1 text-slate-400">{fmt(c.at)}</td><td><code>{c.action}</code></td><td>{c.client ?? '—'} · {c.user ?? '—'}</td><td className="max-w-[140px] truncate">{c.filmId ?? '—'}</td><td className={OUTCOME_STYLE[c.outcome] ?? ''}>{c.outcome}{c.ms != null ? ` · ${c.ms} ms` : ''}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </Panel>
        <Panel title="Trabajos ejecutados" icon={<RefreshCw className="h-4 w-4 text-sky-300" />}>
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#0b0f1d] text-slate-400"><tr><th className="py-1">Trabajo</th><th>Objetivo</th><th>Estado</th><th>Intentos</th><th>Actualizado</th></tr></thead>
              <tbody>{data.jobs.map((j) => (
                <tr key={j.id} className="border-t border-white/5" title={j.error ?? ''}><td className="py-1"><code>{j.kind}</code>{j.paid && <Lock className="ml-1 inline h-3 w-3 text-amber-300" />}</td><td>{j.target}</td><td className={JOB_STYLE[j.state] ?? ''}>{j.state}</td><td>{j.attempts}</td><td className="text-slate-400">{fmt(j.updatedAt)}</td></tr>
              ))}</tbody>
            </table>
            {data.jobs.length === 0 && <p className="text-sm text-slate-400">Aún no hay trabajos.</p>}
          </div>
        </Panel>
      </section>

      <section className="mt-6 mb-10">
        <Panel title="Errores y bloqueos" icon={<ShieldCheck className="h-4 w-4 text-red-300" />}>
          {data.errors.length === 0 ? <p className="text-sm text-slate-400">Sin errores recientes.</p> : (
            <ul className="max-h-60 space-y-1 overflow-auto text-xs">{data.errors.map((e, i) => (<li key={i}><span className="text-slate-500">{fmt(e.at)}</span> · <code>{e.action}</code> · <span className={OUTCOME_STYLE[e.outcome] ?? ''}>{e.outcome}</span> — {e.error}</li>))}</ul>
          )}
        </Panel>
      </section>
    </main>
  );
}
