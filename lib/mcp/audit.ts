/**
 * Audit Logger: registro append-only encadenado por hash (cada línea incluye el hash de la anterior),
 * de modo que borrar o editar una línea rompe la cadena y `verifyAuditChain` lo detecta.
 * Nunca guarda tokens, claves ni el contenido completo de los argumentos: solo un resumen acotado.
 */
import { createHash, randomUUID } from 'node:crypto';
import { appendLine, mcpPath, readLines, withLock } from './store';

export type AuditOutcome = 'ok' | 'denied' | 'error' | 'pending' | 'blocked';
export type AuditEntry = {
  id: string;
  at: string;
  actor: { userId?: string; orgId?: string; clientId?: string; via: 'mcp' | 'control-center' | 'oauth' | 'system' };
  action: string;
  filmId?: string;
  outcome: AuditOutcome;
  detail?: Record<string, unknown>;
  costUsd?: number;
  durationMs?: number;
  prevHash: string;
  hash: string;
};

const AUDIT_FILE = () => mcpPath('audit.jsonl');
const SECRET_KEYS = /(token|secret|password|passphrase|authorization|apikey|api_key|key$|code_verifier|code)$/i;

/** Resumen seguro de argumentos: recorta textos largos y oculta campos sensibles. */
export function summarize(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 160 ? value.slice(0, 157) + '…(' + value.length + ')' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth > 2) return '[…]';
  if (Array.isArray(value)) return value.length > 8 ? [...value.slice(0, 8).map((v) => summarize(v, depth + 1)), '…+' + (value.length - 8)] : value.map((v) => summarize(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 24)) {
      out[k] = SECRET_KEYS.test(k) ? '[oculto]' : summarize(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

function hashOf(entry: Omit<AuditEntry, 'hash'>) {
  return createHash('sha256').update(JSON.stringify(entry)).digest('hex');
}

let lastHashCache: string | null = null;

export async function auditLog(input: Omit<AuditEntry, 'id' | 'at' | 'prevHash' | 'hash'>): Promise<AuditEntry> {
  const file = AUDIT_FILE();
  return withLock(file, async () => {
    if (lastHashCache === null) {
      const lines = await readLines(file);
      lastHashCache = lines.length ? (JSON.parse(lines[lines.length - 1]) as AuditEntry).hash : 'genesis';
    }
    const base: Omit<AuditEntry, 'hash'> = {
      id: randomUUID(), at: new Date().toISOString(), ...input,
      detail: input.detail ? summarize(input.detail) as Record<string, unknown> : undefined,
      prevHash: lastHashCache
    };
    const entry: AuditEntry = { ...base, hash: hashOf(base) };
    await appendLine(file, JSON.stringify(entry));
    lastHashCache = entry.hash;
    return entry;
  });
}

/** Solo para pruebas: olvida la caché del último hash (cuando cambia VIRALCINE_DATA_DIR). */
export function resetAuditCache() { lastHashCache = null; }

export async function readAudit(filter: { limit?: number; orgId?: string; filmId?: string; outcome?: AuditOutcome } = {}) {
  const lines = await readLines(AUDIT_FILE());
  const all = lines.map((l) => JSON.parse(l) as AuditEntry);
  const filtered = all.filter((e) => (!filter.orgId || e.actor.orgId === filter.orgId) &&
    (!filter.filmId || e.filmId === filter.filmId) && (!filter.outcome || e.outcome === filter.outcome));
  return filtered.slice(-Math.max(1, Math.min(1000, filter.limit ?? 200))).reverse();
}

export async function verifyAuditChain() {
  const lines = await readLines(AUDIT_FILE());
  let prev = 'genesis';
  for (let i = 0; i < lines.length; i++) {
    const entry = JSON.parse(lines[i]) as AuditEntry;
    const { hash, ...rest } = entry;
    if (entry.prevHash !== prev || hashOf(rest) !== hash) return { valid: false, entries: lines.length, brokenAt: i + 1 };
    prev = hash;
  }
  return { valid: true, entries: lines.length, brokenAt: null as number | null };
}
