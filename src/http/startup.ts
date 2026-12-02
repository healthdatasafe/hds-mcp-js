import type { RequestListener } from 'node:http';
import type { OAuthMetadata } from '@modelcontextprotocol/sdk/shared/auth.js';
import { packageName, version } from '../server.ts';
import { adapterBasePath } from './paths.ts';

export type IssuerMetadata = OAuthMetadata & { introspection_endpoint?: string };

/** The issuer's RFC 8414 metadata. Throws on a network error, a timeout or a non-2xx answer. */
export async function fetchIssuerMetadata (issuer: string): Promise<IssuerMetadata> {
  const res = await fetch(`${issuer}/.well-known/oauth-authorization-server`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Cannot read the authorization server metadata of ${issuer}: HTTP ${res.status}`);
  return await res.json() as IssuerMetadata;
}

/** `fetch failed` alone says nothing: add the cause (e.g. `getaddrinfo EAI_AGAIN <host>`). */
export function errorText (err: unknown): string {
  const e = err as Error & { cause?: Error };
  return e?.cause?.message ? `${e.message}: ${e.cause.message}` : String(e?.message ?? e);
}

export interface RetryOptions {
  minDelayMs?: number;
  maxDelayMs?: number;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Calls `load` until it succeeds, waiting `minDelayMs` after the first failure and doubling up to `maxDelayMs`.
 * No bound: a DNS window at startup must not leave the process to die and Docker to give up (B-2026-12-01-44).
 */
export async function retryUntilLoaded<T> (load: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const { minDelayMs = 1000, maxDelayMs = 60_000, onRetry } = opts;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt++) {
    try {
      return await load();
    } catch (err) {
      const delayMs = Math.min(maxDelayMs, minDelayMs * 2 ** (attempt - 1));
      onRetry?.(err, attempt, delayMs);
      await sleep(delayMs);
    }
  }
}

/**
 * The HTTP handler while the issuer's metadata loads: `/status` answers 503 `starting` (the synthetics and the deploy
 * healthcheck see a not-ready MCP), every other route 503. After `ready(app)` every request goes to the app.
 */
export function startupGate (publicUrl: URL) {
  const statusPaths = new Set(['/status', `${adapterBasePath(publicUrl.pathname)}status`]);
  const reason = 'waiting for the authorization server metadata';
  let app: RequestListener | null = null;
  const handler: RequestListener = (req, res) => {
    if (app) { app(req, res); return; }
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const body = statusPaths.has(path)
      ? { status: 'starting', name: packageName, version, reason }
      : { error: 'service starting', reason };
    res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '5' }).end(JSON.stringify(body));
  };
  return { handler, ready (a: RequestListener) { app = a; } };
}
