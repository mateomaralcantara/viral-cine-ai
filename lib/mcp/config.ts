/** Configuración pública del MCP Gateway (nunca contiene secretos). */
export const MCP_SERVER_NAME = 'viralcine-mcp-gateway';
export const MCP_SERVER_VERSION = '0.1.0';
export const ACCESS_TOKEN_TTL_S = 60 * 60;            // 1 hora
export const REFRESH_TOKEN_TTL_S = 30 * 24 * 60 * 60; // 30 días
export const AUTH_CODE_TTL_S = 5 * 60;                // 5 minutos

/**
 * URL base pública (HTTPS) con la que ChatGPT y Claude llegan al estudio.
 * VIRALCINE_MCP_PUBLIC_URL manda (p. ej. el túnel HTTPS). Si no está, se usa la del request
 * (útil en local con MCP Inspector).
 */
export function publicBaseUrl(request?: Request): string {
  const configured = process.env.VIRALCINE_MCP_PUBLIC_URL?.trim().replace(/\/+$/, '');
  if (configured) {
    const u = new URL(configured);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !local) throw new Error('VIRALCINE_MCP_PUBLIC_URL debe ser HTTPS.');
    return u.origin;
  }
  if (!request) return 'http://127.0.0.1:' + (process.env.V7_STUDIO_LOCAL_PORT || '3010');
  // Next.js puede normalizar request.url a «localhost» aunque el cliente llegue por 127.0.0.1:
  // la URL pública es la que el cliente usó (cabecera Host), no la interna.
  const url = new URL(request.url);
  const host = (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? url.host).split(',')[0].trim();
  const proto = (request.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')).split(',')[0].trim();
  if (!/^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(host) || (proto !== 'http' && proto !== 'https')) return url.origin;
  return proto + '://' + host;
}

export function mcpResourceUrl(request?: Request) {
  return publicBaseUrl(request) + '/mcp';
}

export function protectedResourceMetadataUrl(request?: Request) {
  return publicBaseUrl(request) + '/.well-known/oauth-protected-resource/mcp';
}
