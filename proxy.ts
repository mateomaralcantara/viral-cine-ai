import { NextRequest, NextResponse } from 'next/server';
import { isExternalRequest } from '@/lib/v7/security/external-request';

export function proxy(request: NextRequest) {
  // Por un túnel (ChatGPT/Claude) solo se publica el MCP: /mcp, /oauth, /.well-known y /api/mcp,
  // que el matcher deja fuera de este proxy. El estudio y su API siguen siendo solo locales.
  // En Vercel (o con STUDIO_ALLOW_REMOTE=true) toda petición viene reenviada: ahí manda STUDIO_ACCESS_KEY.
  if (!process.env.VERCEL && process.env.STUDIO_ALLOW_REMOTE !== 'true' && isExternalRequest(request.headers)) {
    return new NextResponse('No encontrado', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const accessKey = process.env.STUDIO_ACCESS_KEY;
  if (!accessKey) return NextResponse.next();

  const authorization = request.headers.get('authorization');
  if (authorization?.startsWith('Basic ')) {
    const decoded = atob(authorization.slice(6));
    const [, password = ''] = decoded.split(':');
    if (password === accessKey) return NextResponse.next();
  }

  return new NextResponse('Acceso privado de ViralCine Studio', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="ViralCine Studio"' }
  });
}

export const config = {
  // /mcp, /oauth, /.well-known y /api/mcp tienen su propia autenticación (OAuth / URL firmada).
  matcher: ['/((?!_next/static|_next/image|favicon.ico|mcp|oauth/|\\.well-known/|api/mcp/).*)']
};
