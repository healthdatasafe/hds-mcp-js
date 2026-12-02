#!/usr/bin/env node
import http from 'node:http';
import { createHttpApp } from './http/app.ts';
import { exchangeVerifier } from './http/exchange.ts';
import { introspectionVerifier } from './http/introspection.ts';
import { rawMode } from './http/raw.ts';
import { addressedAccount } from './http/perUser.ts';
import { adapterBasePath } from './http/paths.ts';
import { httpMethods, initHttpObservability, toolMethods, toolObserver } from './http/observability.ts';
import { errorText, fetchIssuerMetadata, retryUntilLoaded, startupGate } from './http/startup.ts';
import { setToolObserver, TOOL_NAMES, version } from './server.ts';
import { platformOf, resolveServiceInfoUrl } from './lib/hostPolicy.ts';
import { safeLog } from './lib/scrubber.ts';
import { issuesConfig } from './tools/reportProblem.ts';

function required (name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

const issuer = required('HDS_MCP_ISSUER').replace(/\/$/, '');
const publicUrl = new URL(required('HDS_MCP_PUBLIC_URL'));
const serviceInfoUrl = resolveServiceInfoUrl(process.env.HDS_MCP_SERVICE_INFO ?? 'demo');
const port = Number(process.env.PORT ?? 3000);
// report_problem's issue intake: a misconfiguration fails here, not at the first report.
const issues = issuesConfig();

// Token exchange (RFC 8693, plan 118 item 6) once the core supports it and the row carries --can-exchange.
const tokenExchange = process.env.HDS_MCP_TOKEN_EXCHANGE === 'true';
// perki's gate (plan 118): no production MCP without token exchange; passing the connector's token through is demo only.
if (platformOf(serviceInfoUrl) === 'production' && !tokenExchange) {
  throw new Error('A production MCP needs HDS_MCP_TOKEN_EXCHANGE=true (token passthrough is demo only)');
}
// Per-user addresses (plan 118 PER-USER-ADDRESS.md), e.g. "api.datasafe.dev", behind a core of rc.75 or later (R11
// sets the addressing headers): the core's exchange checks the per-user audience (R10), introspection here only knows
// the configured one.
const perUserDomain = process.env.HDS_MCP_PER_USER_DOMAIN?.trim().toLowerCase() || undefined;
if (perUserDomain && !tokenExchange) throw new Error('HDS_MCP_PER_USER_DOMAIN needs HDS_MCP_TOKEN_EXCHANGE=true');
const verifierConfig = {
  clientId: required('HDS_MCP_INTROSPECT_CLIENT_ID'),
  clientSecret: required('HDS_MCP_INTROSPECT_CLIENT_SECRET'),
  resourceUrl: publicUrl,
  serviceInfoUrl
};

// Raw mode (plan 118 RAW-MODE.md): sign in by link for clients without the connector OAuth. Off unless set.
const raw = process.env.HDS_MCP_RAW === 'true'
  // The sidecar route keeps the client's Host (create-sidecar.sh: `proxy_set_header Host $http_host`).
  ? rawMode({
    serviceInfoUrl,
    allowedHosts: [publicUrl.host, `${publicUrl.hostname}:${publicUrl.port || 443}`],
    perUserLabel: (headers) => addressedAccount(headers, perUserDomain, adapterBasePath(publicUrl.pathname))?.name ?? null
  })
  : null;

const methods = httpMethods(publicUrl.pathname);
const obs = await initHttpObservability(process.env, String(version), [...methods, ...toolMethods(TOOL_NAMES)]);
if (obs) setToolObserver(toolObserver(obs));

// Listen before the issuer's metadata is loaded: until then /status and every route answer 503 (B-2026-12-01-44).
const gate = startupGate(publicUrl);
const server = http.createServer(gate.handler).listen(port);

// Flush the last telemetry window on a Dokku stop / redeploy; raw mode deletes the accesses it holds.
process.once('SIGTERM', () => {
  server.close();
  Promise.allSettled([raw?.closeAll(), obs?.stop()]).finally(() => process.exit(0));
});

// A DNS window or an issuer restart must not kill the process: retry, 1 s doubling up to 60 s, until it answers.
const oauthMetadata = await retryUntilLoaded(() => fetchIssuerMetadata(issuer), {
  onRetry: (err, attempt, delayMs) => safeLog(`hds-mcp: cannot load the metadata of ${issuer} (attempt ${attempt}): ${errorText(err)}; retrying in ${delayMs / 1000} s`)
});

const secretEndpoint = tokenExchange ? oauthMetadata.token_endpoint : oauthMetadata.introspection_endpoint;
if (!secretEndpoint) throw new Error(`${issuer} publishes no ${tokenExchange ? 'token' : 'introspection'} endpoint`);
// The MCP posts its client secret there: https, on the issuer's own host only.
const secretUrl = new URL(secretEndpoint);
if (secretUrl.protocol !== 'https:' || secretUrl.host !== new URL(issuer).host) {
  throw new Error(`${issuer} publishes an endpoint off its own https host: ${secretUrl.href}`);
}

const app = createHttpApp({
  publicUrl,
  oauthMetadata,
  observability: obs ? { obs, methods } : null,
  // e.g. "claude=hds-mcp-claude,chatgpt=hds-mcp-chatgpt,claude-code=hds-mcp-claude-code"
  connectorClients: Object.fromEntries((process.env.HDS_MCP_CONNECTOR_CLIENTS ?? '').split(',')
    .map((p) => p.split('=').map((s) => s.trim())).filter((kv) => kv.length === 2 && kv[0] && kv[1])),
  allowedOrigins: (process.env.HDS_MCP_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  // Space-separated, e.g. "offline_access hds/stream/body.read". Claude Code sends no scope and asks for these.
  scopesSupported: (process.env.HDS_MCP_SCOPES ?? '').split(/\s+/).filter(Boolean),
  raw,
  perUserDomain,
  platform: platformOf(serviceInfoUrl),
  verifier: tokenExchange
    ? exchangeVerifier({ ...verifierConfig, tokenEndpoint: secretEndpoint })
    : introspectionVerifier({
      ...verifierConfig,
      introspectionEndpoint: secretEndpoint,
      // On by default (plan 115 review S-3); `false` only for a core older than rc.70 or rows without --audience.
      requireAudience: process.env.HDS_MCP_REQUIRE_AUDIENCE !== 'false'
    })
});
gate.ready(app);
safeLog(`hds-mcp HTTP listening on :${port}, resource ${publicUrl.href}, issuer ${issuer}, ${tokenExchange ? 'token exchange' : 'introspection'}${raw ? ', raw mode on' : ''}${perUserDomain ? `, per-user on *.${perUserDomain}` : ''}${issues ? `, reports to ${issues.base.origin}${issues.key ? ` as ${issues.keyId}` : ' (anonymous)'}` : ''}`);
