/** Errores tipados de las herramientas MCP. Nunca incluyen secretos ni trazas internas. */
export type McpErrorCode =
  | 'forbidden' | 'not_found' | 'invalid' | 'conflict' | 'blocked' | 'rate_limited'
  | 'pending_capability' | 'spend_approval_required' | 'budget_exceeded' | 'uncertain_charge' | 'internal';

export class McpToolError extends Error {
  constructor(public code: McpErrorCode, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

export const forbidden = (m: string) => new McpToolError('forbidden', m);
export const notFound = (m: string) => new McpToolError('not_found', m);
export const invalid = (m: string) => new McpToolError('invalid', m);
export const blocked = (m: string) => new McpToolError('blocked', m);

/**
 * Capacidad pendiente: el servicio interno aún no existe o no está conectado.
 * Se reporta así, nunca se simula un éxito.
 */
export const pendingCapability = (what: string, reason: string, phase: number) =>
  new McpToolError('pending_capability', `${what}: pendiente (fase ${phase}). ${reason}`, { phase });

/** Convierte cualquier error en un mensaje público seguro. */
export function publicError(error: unknown): { code: McpErrorCode; message: string; extra: Record<string, unknown> } {
  if (error instanceof McpToolError) return { code: error.code, message: error.message, extra: error.extra };
  if (error && typeof error === 'object' && 'issues' in error) {
    const issues = (error as { issues: Array<{ path: PropertyKey[]; message: string }> }).issues;
    return { code: 'invalid', message: issues.map((i) => (i.path.length ? i.path.join('.') + ': ' : '') + i.message).join('; ').slice(0, 600), extra: {} };
  }
  // Errores del dominio V7 (validaciones en español) se pueden mostrar; se recortan y se limpian rutas.
  const msg = error instanceof Error ? error.message : String(error);
  const safe = msg.replace(/[A-Za-z]:\\[^\s'"]+|\/(home|root|Users|tmp)\/[^\s'"]+/g, '[ruta]').replace(/(sk|key|token)[-_][A-Za-z0-9]{8,}/gi, '[oculto]');
  return { code: 'internal', message: safe.slice(0, 400), extra: {} };
}
