/**
 * Almacén persistente del MCP Gateway (disco del estudio, `.data/mcp`).
 * Escrituras atómicas (archivo temporal + rename) y exclusión mutua por archivo dentro del proceso,
 * para que dos llamadas MCP concurrentes nunca pisen el mismo JSON.
 */
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dataRoot } from '@/lib/storage/project-store';

export function mcpRoot() {
  return path.join(dataRoot(), 'mcp');
}

export function mcpPath(...parts: string[]) {
  for (const p of parts) if (!/^[a-zA-Z0-9._:-]+$/.test(p) || p === '..' || p === '.') throw new Error('Ruta MCP inválida.');
  return path.join(mcpRoot(), ...parts);
}

const queues = new Map<string, Promise<unknown>>();

/** Ejecuta `fn` en exclusión mutua para la clave dada (normalmente la ruta del archivo). */
export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const chained = previous.then(() => current);
  queues.set(key, chained);
  await previous.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (queues.get(key) === chained) queues.delete(key);
  }
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  }
}

export async function writeJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + randomUUID();
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  try {
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/** Lee, transforma y guarda un JSON bajo candado. Devuelve lo que devuelva `fn`. */
export async function updateJson<T, R>(file: string, fallback: T, fn: (current: T) => { next: T; result: R } | Promise<{ next: T; result: R }>): Promise<R> {
  return withLock(file, async () => {
    const current = await readJson<T>(file, fallback);
    const { next, result } = await fn(current);
    await writeJson(file, next);
    return result;
  });
}

export async function appendLine(file: string, line: string) {
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, line.endsWith('\n') ? line : line + '\n', 'utf8');
}

export async function readLines(file: string): Promise<string[]> {
  try {
    return (await readFile(file, 'utf8')).split('\n').filter(Boolean);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
