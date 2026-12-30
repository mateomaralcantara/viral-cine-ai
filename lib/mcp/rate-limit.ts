/** Límite de llamadas en memoria (ventana deslizante) por clave: token, cliente o IP. */
const buckets = new Map<string, number[]>();

export type RateRule = { limit: number; windowMs: number };
export const RATE_RULES = {
  mcp: { limit: 120, windowMs: 60_000 },          // llamadas MCP por conexión y minuto
  write: { limit: 30, windowMs: 60_000 },         // herramientas de escritura por minuto
  paid: { limit: 3, windowMs: 60 * 60_000 },      // generaciones pagadas por hora
  oauth: { limit: 20, windowMs: 60_000 },         // intentos OAuth por IP y minuto
  login: { limit: 8, windowMs: 15 * 60_000 }      // contraseñas por usuario/IP cada 15 min
} satisfies Record<string, RateRule>;

export function rateLimit(key: string, rule: RateRule, at = Date.now()) {
  const list = (buckets.get(key) ?? []).filter((t) => t > at - rule.windowMs);
  if (list.length >= rule.limit) {
    buckets.set(key, list);
    return { allowed: false, retryAfterS: Math.max(1, Math.ceil((list[0] + rule.windowMs - at) / 1000)) };
  }
  list.push(at);
  buckets.set(key, list);
  if (buckets.size > 20_000) for (const [k, v] of buckets) if (!v.length || v[v.length - 1] < at - 3_600_000) buckets.delete(k);
  return { allowed: true, retryAfterS: 0 };
}

export function clientIp(request: Request) {
  return (request.headers.get('x-forwarded-for')?.split(',')[0] ?? request.headers.get('x-real-ip') ?? 'local').trim().slice(0, 64);
}

export function resetRateLimits() { buckets.clear(); }
