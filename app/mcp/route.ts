/**
 * Endpoint MCP (Streamable HTTP, modo sin sesión): POST /mcp.
 * Cada petición se autentica (OAuth Bearer), se construye el servidor para esa identidad y se responde
 * en JSON. Ningún render largo se mantiene en esta conexión: la producción devuelve jobId.
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { authenticateMcpRequest } from '@/lib/mcp/auth/gateway';
import { buildMcpServer } from '@/lib/mcp/server';
import { jsonResponse, preflight, withCors } from '@/lib/mcp/http';
import { reconcileJobs } from '@/lib/mcp/jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handle(request: Request) {
  const auth = await authenticateMcpRequest(request);
  if (!auth.ok) return withCors(auth.response);
  const server = buildMcpServer(auth.ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  void reconcileJobs().catch(() => undefined);
  try {
    const response = await transport.handleRequest(request, {
      authInfo: { token: 'redacted', clientId: auth.ctx.clientId, scopes: auth.ctx.scopes, extra: { userId: auth.ctx.userId, orgId: auth.ctx.orgId } }
    });
    return withCors(response);
  } finally {
    // En modo sin sesión el servidor vive solo esta petición.
    void transport.close().catch(() => undefined);
    void server.close().catch(() => undefined);
  }
}

export const POST = handle;
export async function GET(request: Request) {
  // Sin sesiones no hay stream SSE de servidor→cliente: 405 como indica la especificación.
  const auth = await authenticateMcpRequest(request);
  if (!auth.ok) return withCors(auth.response);
  return jsonResponse({ jsonrpc: '2.0', error: { code: -32000, message: 'Método no permitido: usa POST (Streamable HTTP sin sesión).' }, id: null }, 405, { Allow: 'POST, OPTIONS' });
}
export async function DELETE() {
  return jsonResponse({ jsonrpc: '2.0', error: { code: -32000, message: 'Sin sesiones que cerrar.' }, id: null }, 405, { Allow: 'POST, OPTIONS' });
}
export const OPTIONS = preflight;
