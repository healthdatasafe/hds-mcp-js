import { safeLog } from '../lib/scrubber.ts';
import { policyFetch, TIMEOUT_MS, UpstreamError } from '../lib/fetchPolicy.ts';

const DEFAULT_PACK_URL = 'https://model.datasafe.dev/pack.json';

export interface ItemDef {
  version?: string;
  label?: Record<string, string>;
  description?: Record<string, string>;
  streamId: string;
  // Absent on items with a unit choice: see variations.eventType.
  eventType?: string;
  type: string;
  repeatable?: string;
  unit?: string;
  scale?: unknown;
  options?: unknown;
  variations?: { eventType?: { options?: Array<{ value?: string; loinc?: string }> } };
  [k: string]: unknown;
}

/** data-model 4.91.0: which coded stream a lab result with no item of its own goes to (its src/labResultThemes.js) */
export interface LabResultThemes {
  /** the code system of `codes`: http://loinc.org */
  system: string;
  /** a theme is a consent unit of its own; closed: only a code listed under it is ever written to its streams */
  themes: Record<string, { closed: boolean }>;
  /** a specimen's coded stream (the residual one) → theme → the stream of that theme beside it */
  streams: Record<string, Record<string, string>>;
  /** a LOINC code → its theme, whatever the specimen */
  codes: Record<string, string>;
}

export interface DataModelPack {
  version?: string;
  publicationDate?: string;
  items: Record<string, ItemDef>;
  streams?: any;
  eventTypes?: any;
  datasources?: any;
  conversions?: any;
  /** data-model 4.17.0: kind → class / type Codings of a file/xds-v1 document */
  documentKinds?: any;
  /** data-model 4.91.0 */
  labResultThemes?: LabResultThemes;
}

let cached: DataModelPack | null = null;
let loadingPromise: Promise<DataModelPack> | null = null;

export async function loadPack (url?: string): Promise<DataModelPack> {
  if (cached) return cached;
  if (loadingPromise) return loadingPromise;
  const packUrl = url ?? DEFAULT_PACK_URL;
  loadingPromise = (async () => {
    safeLog(`Loading HDS data-model pack from ${packUrl}`);
    const res = await policyFetch(packUrl, {}, TIMEOUT_MS.pack);
    if (!res.ok) throw new UpstreamError(`Failed to load data-model pack: HTTP ${res.status}`, res.status);
    const pack = await res.json() as DataModelPack;
    if (!pack.items || typeof pack.items !== 'object') {
      throw new Error('Pack did not contain an `items` object');
    }
    cached = pack;
    safeLog(`Pack loaded: data-model ${pack.version ?? '(version unknown)'}, ${Object.keys(pack.items).length} items`);
    return pack;
  })();
  // A failed load (timeout, outage) is retried by the next call, not kept for the life of the process.
  loadingPromise.catch(() => { loadingPromise = null; });
  return loadingPromise;
}

export function en (loc: Record<string, string> | undefined): string {
  return localized(loc, 'en');
}

/** The text in `lang`, falling back to English, then to any locale. */
export function localized (loc: Record<string, string> | undefined, lang: string): string {
  if (!loc) return '';
  return loc[lang] ?? loc.en ?? Object.values(loc)[0] ?? '';
}
