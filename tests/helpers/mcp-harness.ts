/** Utilidades de prueba del MCP Gateway: estudio temporal, usuarios, OAuth y llamadas JSON-RPC sin red. */
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BASE = 'http://127.0.0.1:3010';
export function freshDataDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'viralcine-mcp-'));
  process.env.VIRALCINE_DATA_DIR = dir;
  return dir;
}

export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

let rpcId = 1;
export async function rpc(post: (r: Request) => Promise<Response>, token: string | null, method: string, params: Record<string, unknown> = {}) {
  const res = await post(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params })
  }));
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

export async function call(post: (r: Request) => Promise<Response>, token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(post, token, 'tools/call', { name, arguments: args });
  if (r.body?.error) return { isError: true, data: { ok: false, code: 'jsonrpc', error: r.body.error.message } as Record<string, unknown> };
  const result = r.body.result;
  const text = String(result.content?.[0]?.text ?? '');
  let data: Record<string, any>;
  try { data = result.structuredContent ?? JSON.parse(text); } catch { data = { ok: false, code: 'invalid', error: text }; }
  return { isError: result.isError === true, data };
}
