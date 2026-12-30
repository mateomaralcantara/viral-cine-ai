// Detecta peticiones que llegan desde fuera de la PC, aunque el socket sea 127.0.0.1
// (túneles como cloudflared o ngrok se conectan al estudio desde la propia máquina).
// Ojo: Next.js añade x-forwarded-for/host/proto incluso en local, así que no sirven solas:
// se decide por el Host (y x-forwarded-host) y por las cabeceras que solo ponen los túneles.
// Sin imports: lo usan proxy.ts y local-studio-session.ts.
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const TUNNEL_HEADERS = ['cf-connecting-ip', 'cf-ray', 'cf-warp-tag-id', 'true-client-ip', 'ngrok-trace-id', 'x-real-ip', 'forwarded'];

function hostnameOf(value: string): string {
  const host = value.split(',')[0].trim().toLowerCase();
  return host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
}

export function isExternalRequest(headers: Headers): boolean {
  for (const name of TUNNEL_HEADERS) if (headers.has(name)) return true;
  for (const name of ['host', 'x-forwarded-host']) {
    const value = headers.get(name);
    if (value && !LOOPBACK.has(hostnameOf(value))) return true;
  }
  return false;
}
