import open from 'open';
import { safeLog } from '../lib/scrubber.ts';
import { policyFetch, UpstreamError } from '../lib/fetchPolicy.ts';

export const APP_ID = 'hds-mcp';

/** The purpose line the sign-in page shows under the app's name (requesterDisplay, open-pryv.io rc.94+): ≤ 140 characters. */
export const MCP_PURPOSE = {
  en: 'Lets an AI assistant read and add to your health data through MCP',
  fr: 'Permet à un assistant IA de lire et d\'ajouter à vos données de santé via MCP'
};
export const RAW_MCP_PURPOSE = {
  en: 'Lets an AI assistant read and add to your health data through MCP, for this assistant session only; the access expires on its own',
  fr: 'Permet à un assistant IA de lire et d\'ajouter à vos données de santé via MCP, pour cette session seulement ; l\'accès expire de lui-même'
};
const POLL_INTERVAL_MS_DEFAULT = 1000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;

interface ServiceInfo {
  register: string;
  access: string;
  api: string;
  name?: string;
}

interface AuthRequestResponse {
  status: 'NEED_SIGNIN' | 'ACCEPTED' | 'REFUSED';
  key?: string;
  url?: string;
  authUrl?: string;
  poll?: string;
  poll_rate_ms?: number;
  apiEndpoint?: string;
  username?: string;
  token?: string;
  message?: string;
}

export interface RequestedPermission {
  streamId: string;
  level: 'read' | 'contribute' | 'manage';
  defaultName?: string;
}

export async function fetchServiceInfo (serviceInfoUrl: string): Promise<ServiceInfo> {
  const res = await policyFetch(serviceInfoUrl);
  if (!res.ok) throw new UpstreamError(`service-info fetch failed: HTTP ${res.status}`, res.status);
  const info = await res.json() as ServiceInfo;
  if (info.access == null) throw new Error('service-info missing `access` URL');
  return info;
}

export async function runAuthFlow (
  serviceInfoUrl: string,
  requestedPermissions: RequestedPermission[],
  requestingAppId: string = APP_ID
): Promise<{ apiEndpoint: string; username: string }> {
  const info = await fetchServiceInfo(serviceInfoUrl);

  // POST the bare `info.access` URL — the appId is carried in the body as
  // `requestingAppId`. POSTing to `info.access + APP_ID` hits the sign-in
  // page's result-reporting endpoint and returns HTTP 400.
  const initRes = await policyFetch(info.access, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      requestingAppId,
      requestedPermissions,
      // The name the sign-in page shows (as declared by the app) instead of the bare id (open-pryv.io rc.94+).
      requesterDisplay: requestingAppId === APP_ID
        ? { name: 'Health Data Safe MCP', purpose: MCP_PURPOSE }
        : { name: 'Health Data Safe MCP (raw)', purpose: RAW_MCP_PURPOSE },
      languageCode: 'en',
      returnURL: 'self'
    })
  });
  if (!initRes.ok) {
    throw new UpstreamError(`auth request failed: HTTP ${initRes.status} ${await safeText(initRes)}`, initRes.status);
  }
  const init = await initRes.json() as AuthRequestResponse;
  if (init.status !== 'NEED_SIGNIN' || !init.poll || !(init.authUrl ?? init.url)) {
    throw new Error(`auth request returned unexpected status: ${init.status}`);
  }

  const authUrl = init.authUrl ?? init.url!;
  safeLog(`Opening browser for HDS sign-in: ${authUrl}`);
  await open(authUrl);

  const pollUrl = init.poll;
  const intervalMs = init.poll_rate_ms ?? POLL_INTERVAL_MS_DEFAULT;
  const deadline = Date.now() + POLL_TIMEOUT_MS;

  while (Date.now() < deadline) {
    await sleep(intervalMs);
    let pollRes: Response;
    try {
      pollRes = await policyFetch(pollUrl);
    } catch (err) {
      safeLog(`poll failed (${(err as Error).message}), continuing`);
      continue;
    }
    if (!pollRes.ok) {
      safeLog(`poll non-OK (${pollRes.status}), continuing`);
      continue;
    }
    const data = await pollRes.json() as AuthRequestResponse;
    if (data.status === 'ACCEPTED') {
      if (!data.apiEndpoint || !data.username) {
        throw new Error('auth accepted but apiEndpoint/username missing');
      }
      return { apiEndpoint: data.apiEndpoint, username: data.username };
    }
    if (data.status === 'REFUSED') {
      throw new Error(`auth refused: ${data.message ?? 'no reason given'}`);
    }
  }
  throw new Error('auth timed out — please re-run hds.connect');
}

async function safeText (res: Response): Promise<string> {
  try { return await res.text(); } catch { return ''; }
}

function sleep (ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
