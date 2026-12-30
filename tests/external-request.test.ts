import assert from 'node:assert/strict';
import test from 'node:test';
import { isExternalRequest } from '../lib/v7/security/external-request';
import { localOriginAllowed } from '../lib/v7/security/local-studio-session';

const req = (headers: Record<string, string>) => new Request('http://localhost:3010/api/v7/local-studio-pair', { headers });

test('el estudio local no acepta peticiones que llegan por un túnel', () => {
  const prev = process.env.NODE_ENV;
  (process.env as Record<string, string>).NODE_ENV = 'development';
  try {
    assert.equal(isExternalRequest(new Headers({ host: '127.0.0.1:3010' })), false);
    assert.equal(isExternalRequest(new Headers({ host: 'localhost:3010' })), false);
    assert.equal(isExternalRequest(new Headers({ host: '[::1]:3010' })), false);
    assert.equal(isExternalRequest(new Headers({ host: 'abc.trycloudflare.com' })), true);
    assert.equal(isExternalRequest(new Headers({ host: '127.0.0.1:3010', 'cf-connecting-ip': '203.0.113.9' })), true);
    assert.equal(isExternalRequest(new Headers({ host: 'localhost:3010', 'x-forwarded-host': 'abc.ngrok.app' })), true);
    assert.equal(isExternalRequest(new Headers({ host: '127.0.0.1:3010', 'x-forwarded-for': '127.0.0.1', 'x-forwarded-host': '127.0.0.1:3010' })), false);
    // Antes: sin Origin y con sec-fetch falsificados, un visitante del túnel obtenía sesión de administrador.
    const forged = { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty' };
    assert.equal(localOriginAllowed(req({ host: '127.0.0.1:3010', ...forged })), true);
    assert.equal(localOriginAllowed(req({ host: 'abc.trycloudflare.com', ...forged })), false);
    assert.equal(localOriginAllowed(req({ host: '127.0.0.1:3010', 'cf-connecting-ip': '203.0.113.9', ...forged })), false);
  } finally { (process.env as Record<string, string | undefined>).NODE_ENV = prev; }
});
