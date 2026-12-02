import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { createHttpApp } from '../src/http/app.ts';
import { errorText, fetchIssuerMetadata, retryUntilLoaded, startupGate } from '../src/http/startup.ts';

const listen = (s: http.Server) => new Promise<string>((resolve) => s.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

const oauthMetadata = { issuer: 'https://issuer.test', authorization_endpoint: 'https://issuer.test/a', token_endpoint: 'https://issuer.test/t', response_types_supported: ['code'] };

test('retryUntilLoaded: backs off 1 s doubling up to 60 s, then returns what loads', async () => {
  const delays: number[] = [];
  const logged: string[] = [];
  let calls = 0;
  const value = await retryUntilLoaded(async () => {
    calls++;
    if (calls <= 8) throw new TypeError('fetch failed', { cause: new Error('getaddrinfo EAI_AGAIN auth.test') });
    return 'metadata';
  }, {
    sleep: async (ms) => { delays.push(ms); },
    onRetry: (err, attempt) => logged.push(`${attempt} ${errorText(err)}`)
  });
  assert.equal(value, 'metadata');
  assert.equal(calls, 9);
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  assert.equal(logged[0], '1 fetch failed: getaddrinfo EAI_AGAIN auth.test');
});

test('fetchIssuerMetadata: a non-2xx answer throws (and is retried), a 2xx returns the metadata', async () => {
  let n = 0;
  const issuer = http.createServer((req, res) => {
    assert.equal(req.url, '/.well-known/oauth-authorization-server');
    if (++n < 3) { res.writeHead(502).end(); return; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(oauthMetadata));
  });
  const base = await listen(issuer);
  try {
    await assert.rejects(fetchIssuerMetadata(base), /HTTP 502/);
    const meta = await retryUntilLoaded(() => fetchIssuerMetadata(base), { minDelayMs: 1, maxDelayMs: 2 });
    assert.equal(meta.issuer, 'https://issuer.test');
    assert.equal(n, 3);
  } finally { issuer.close(); }
});

test('startupGate: 503 on /status and every route until ready, then the app answers', async () => {
  const publicUrl = new URL('http://127.0.0.1/adapter/mcp/mcp');
  const gate = startupGate(publicUrl);
  const s = http.createServer(gate.handler);
  const base = await listen(s);
  try {
    for (const p of ['/status', '/adapter/mcp/status']) {
      const res = await fetch(base + p);
      assert.equal(res.status, 503);
      const body = (await res.json()) as { status: string, reason: string };
      assert.equal(body.status, 'starting');
      assert.match(body.reason, /metadata/);
    }
    const mcp = await fetch(`${base}/adapter/mcp/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(mcp.status, 503);
    assert.equal(mcp.headers.get('retry-after'), '5');
    assert.equal((await fetch(`${base}/.well-known/oauth-protected-resource/adapter/mcp/mcp`)).status, 503);

    gate.ready(createHttpApp({
      publicUrl,
      oauthMetadata,
      allowedOrigins: [],
      verifier: { async verifyAccessToken () { throw new InvalidTokenError('Token is not active'); } }
    }));
    const status = await fetch(`${base}/adapter/mcp/status`);
    assert.equal(status.status, 200);
    assert.equal(((await status.json()) as { status: string }).status, 'ok');
    assert.equal((await fetch(`${base}/.well-known/oauth-protected-resource/adapter/mcp/mcp`)).status, 200);
    const after = await fetch(`${base}/adapter/mcp/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(after.status, 401);
  } finally { s.close(); }
});
