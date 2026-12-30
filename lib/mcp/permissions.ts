/**
 * Permission Engine: organizaciones, usuarios, roles, permisos por película, scopes OAuth
 * e interruptor general (bloqueo de escritura y de generación pagada).
 *
 * Regla: un permiso efectivo = (scope del token) ∩ (rol del usuario en la organización)
 *        ∩ (acceso a la película) ∩ (interruptores del Control Center) ∩ (LOCK-PAID-APIS en .env).
 */
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mcpPath, readJson, updateJson } from './store';

export const MCP_SCOPES = {
  'viralcine.read': 'Leer películas, guiones, personajes, continuidad, presupuestos, trabajos e incidentes.',
  'viralcine.write': 'Escribir guiones, personajes, planificación y dirección (versionado y auditado).',
  'viralcine.jobs': 'Lanzar trabajos gratuitos (montaje, revisión de archivos) y pausar o reanudar trabajos.',
  'viralcine.generate': 'Producción pagada, solo con una autorización de gasto aprobada por una persona en el Control Center.'
} as const;
export type McpScope = keyof typeof MCP_SCOPES;
export const ALL_SCOPES = Object.keys(MCP_SCOPES) as McpScope[];
export const DEFAULT_SCOPES: McpScope[] = ['viralcine.read'];

export type Role = 'owner' | 'productor' | 'director' | 'guionista' | 'observador';
export const ROLE_SCOPES: Record<Role, McpScope[]> = {
  owner: ['viralcine.read', 'viralcine.write', 'viralcine.jobs', 'viralcine.generate'],
  productor: ['viralcine.read', 'viralcine.write', 'viralcine.jobs', 'viralcine.generate'],
  director: ['viralcine.read', 'viralcine.write', 'viralcine.jobs'],
  guionista: ['viralcine.read', 'viralcine.write'],
  observador: ['viralcine.read']
};
/** Solo estos roles pueden aprobar gasto, y solo desde el Control Center (nunca desde un cliente MCP). */
export const SPEND_APPROVER_ROLES: Role[] = ['owner', 'productor'];

export type McpUser = { id: string; orgId: string; username: string; displayName: string; role: Role; passHash: string; disabled?: boolean; createdAt: string };
export type McpOrg = { id: string; name: string; createdAt: string };
export type FilmAcl = { orgId: string; members?: Record<string, Role>; createdBy?: string };
export type McpSettings = {
  /** Interruptor general: si es true, ninguna herramienta de escritura funciona. */
  writesBlocked: boolean;
  /** Si es true, ninguna generación pagada funciona aunque haya autorización. */
  paidBlocked: boolean;
  /** Si es false, /mcp responde 503 a todo. */
  enabled: boolean;
  updatedAt: string;
  updatedBy?: string;
};

export const DEFAULT_ORG = 'estudio';
const usersFile = () => mcpPath('users.json');
const orgsFile = () => mcpPath('orgs.json');
const aclFile = () => mcpPath('film-acl.json');
const settingsFile = () => mcpPath('settings.json');

export const DEFAULT_SETTINGS: McpSettings = { writesBlocked: false, paidBlocked: true, enabled: true, updatedAt: new Date(0).toISOString() };

export async function getSettings(): Promise<McpSettings> {
  return { ...DEFAULT_SETTINGS, ...(await readJson<Partial<McpSettings>>(settingsFile(), {})) };
}

export async function updateSettings(patch: Partial<Pick<McpSettings, 'writesBlocked' | 'paidBlocked' | 'enabled'>>, by: string) {
  return updateJson<Partial<McpSettings>, McpSettings>(settingsFile(), {}, (cur) => {
    const next = { ...DEFAULT_SETTINGS, ...cur, ...patch, updatedAt: new Date().toISOString(), updatedBy: by };
    return { next, result: next };
  });
}

/** LOCK-PAID-APIS: las variables de .env.local siguen mandando sobre todo lo demás. */
export function paidApisUnlockedByEnv() {
  return process.env.ALLOW_PAID_GENERATION === 'true' && process.env.ALLOW_EXTERNAL_API_CALLS === 'true';
}
/** No cambiar de proveedor pagado sin autorización: el fallback pagado queda prohibido salvo que el .env lo permita. */
export function paidFallbackAllowed() {
  return process.env.ALLOW_PAID_PROVIDER_FALLBACK === 'true';
}
export function safeMaxSingleCallUsd() {
  const v = Number(process.env.SAFE_MAX_SINGLE_CALL_USD || 0.5);
  return Number.isFinite(v) && v > 0 ? v : 0.5;
}

// ---------- usuarios y organizaciones ----------

function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return 'scrypt$' + salt.toString('hex') + '$' + hash.toString('hex');
}

export function verifyPassword(password: string, stored: string) {
  const [kind, saltHex, hashHex] = stored.split('$');
  if (kind !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function listUsers(): Promise<McpUser[]> {
  return readJson<McpUser[]>(usersFile(), []);
}
export async function listOrgs(): Promise<McpOrg[]> {
  const orgs = await readJson<McpOrg[]>(orgsFile(), []);
  return orgs.some((o) => o.id === DEFAULT_ORG) ? orgs : [{ id: DEFAULT_ORG, name: 'Estudio ViralCine', createdAt: new Date(0).toISOString() }, ...orgs];
}

export async function createOrg(name: string) {
  const id = 'org-' + randomUUID().slice(0, 8);
  return updateJson<McpOrg[], McpOrg>(orgsFile(), [], (orgs) => {
    const org = { id, name: name.trim().slice(0, 120) || id, createdAt: new Date().toISOString() };
    return { next: [...orgs, org], result: org };
  });
}

export async function createUser(input: { username: string; password: string; displayName?: string; role: Role; orgId?: string }) {
  const username = input.username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new Error('Usuario inválido: 3-40 letras minúsculas, números, punto, guion.');
  if (input.password.length < 10) throw new Error('La contraseña debe tener al menos 10 caracteres.');
  if (!(input.role in ROLE_SCOPES)) throw new Error('Rol inválido.');
  const orgId = input.orgId ?? DEFAULT_ORG;
  if (!(await listOrgs()).some((o) => o.id === orgId)) throw new Error('La organización no existe.');
  return updateJson<McpUser[], Omit<McpUser, 'passHash'>>(usersFile(), [], (users) => {
    if (users.some((u) => u.username === username)) throw new Error('Ese usuario ya existe.');
    const user: McpUser = { id: 'usr-' + randomUUID(), orgId, username, displayName: (input.displayName ?? username).slice(0, 120), role: input.role, passHash: hashPassword(input.password), createdAt: new Date().toISOString() };
    const { passHash: _omit, ...pub } = user;
    return { next: [...users, user], result: pub };
  });
}

export async function setUserDisabled(userId: string, disabled: boolean) {
  return updateJson<McpUser[], boolean>(usersFile(), [], (users) => {
    const found = users.find((u) => u.id === userId);
    if (!found) throw new Error('Usuario no encontrado.');
    found.disabled = disabled;
    return { next: users, result: true };
  });
}

export async function authenticateUser(username: string, password: string): Promise<McpUser | null> {
  const users = await listUsers();
  const user = users.find((u) => u.username === username.trim().toLowerCase());
  // Verificación de tiempo constante también cuando el usuario no existe.
  const ok = verifyPassword(password, user?.passHash ?? 'scrypt$00000000000000000000000000000000$' + '0'.repeat(64));
  return user && ok && !user.disabled ? user : null;
}

export async function getUser(userId: string) {
  return (await listUsers()).find((u) => u.id === userId) ?? null;
}

// ---------- acceso por película ----------

export async function readFilmAcl(): Promise<Record<string, FilmAcl>> {
  return readJson<Record<string, FilmAcl>>(aclFile(), {});
}

/** Películas sin ACL (las creadas antes del MCP) pertenecen a la organización del estudio. */
export async function filmAclFor(filmId: string): Promise<FilmAcl> {
  return (await readFilmAcl())[filmId] ?? { orgId: DEFAULT_ORG };
}

export async function setFilmAcl(filmId: string, acl: FilmAcl) {
  return updateJson<Record<string, FilmAcl>, FilmAcl>(aclFile(), {}, (all) => ({ next: { ...all, [filmId]: acl }, result: acl }));
}

/** Rol efectivo de un usuario en una película (null = sin acceso: aislamiento entre clientes). */
export async function roleInFilm(user: Pick<McpUser, 'id' | 'orgId' | 'role'>, filmId: string): Promise<Role | null> {
  const acl = await filmAclFor(filmId);
  const explicit = acl.members?.[user.id];
  if (explicit) return explicit;
  if (acl.orgId === user.orgId) return user.role;
  return null;
}

export function scopesForRole(role: Role) {
  return ROLE_SCOPES[role];
}

export function parseScopes(raw: string | null | undefined): McpScope[] {
  const asked = (raw ?? '').split(/\s+/).filter(Boolean);
  const valid = asked.filter((s): s is McpScope => s in MCP_SCOPES);
  return [...new Set(valid)];
}
