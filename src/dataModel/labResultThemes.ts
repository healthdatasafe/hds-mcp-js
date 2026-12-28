import type { DataModelPack, LabResultThemes } from './pack.ts';
import { itemCodes } from './codes.ts';

// Which coded stream a lab result with no item of its own goes to (data-model 4.91.0, pack.labResultThemes,
// BLOOD-CHEMISTRY.md § Which coded stream). A theme (infection, immunity, drugs) is a consent unit of its own, so a
// themed result written on its specimen's residual coded stream is shared with whoever reads routine results.

export interface LabResultRoute {
  code: string;
  /** the stream the result goes to; for a code an item owns, the item's stream */
  stream: string;
  /** the code's theme in the table, when it lists the code */
  theme?: string;
  /** the item that owns the code */
  item?: string;
  why: string;
}

/** data-model src/labResultThemes.js `codedStreamFor`, for a residual stream the table names. */
export function codedStreamFor (table: LabResultThemes, codedStream: string, loincCode: string | null): string {
  if (!Object.hasOwn(table.streams, codedStream)) throw new Error(`Lab result themes: "${codedStream}" is not a specimen's coded stream`);
  const byTheme = table.streams[codedStream];
  const theme = loincCode != null && Object.hasOwn(table.codes, loincCode) ? table.codes[loincCode] : undefined;
  return (theme != null && Object.hasOwn(byTheme, theme) && byTheme[theme]) || codedStream;
}

/** The residual coded stream named by its id, or by its specimen alone ("blood" → body-blood-coded). */
export function residualStream (table: LabResultThemes, specimen: string): string {
  if (Object.hasOwn(table.streams, specimen)) return specimen;
  const long = `body-${specimen}-coded`;
  if (Object.hasOwn(table.streams, long)) return long;
  throw new Error(`Lab result themes: "${specimen}" is not a specimen's coded stream. Use one of: ${Object.keys(table.streams).join(', ')}.`);
}

/** The first active item that owns each LOINC code (a result an item owns goes to the item). */
function loincOwners (pack: DataModelPack): Map<string, string> {
  const owners = new Map<string, string>();
  for (const [key, item] of Object.entries(pack.items)) {
    if (item.deprecated === true) continue;
    for (const c of itemCodes(item)) if (c.system === 'LOINC' && !owners.has(c.code)) owners.set(c.code, key);
  }
  return owners;
}

/** Whether the pack's stream tree marks this stream `consentOptIn` */
function isConsentOptIn (streams: unknown, id: string): boolean {
  for (const s of Array.isArray(streams) ? streams : []) {
    if (s?.id === id) return s.consentOptIn === true;
    if (isConsentOptIn(s?.children, id)) return true;
  }
  return false;
}

/** Where each code's result goes from this residual stream. */
export function routeLabResults (pack: DataModelPack, table: LabResultThemes, codedStream: string, codes: string[]): LabResultRoute[] {
  const owners = loincOwners(pack);
  return codes.map((code) => {
    const owner = owners.get(code);
    if (owner != null) {
      const streamId = pack.items[owner].streamId;
      // data-model 4.103.0 (BLOOD-CHEMISTRY.md § Results with no item of their own): a result with no figure stays coded
      return {
        code,
        stream: streamId,
        item: owner,
        why: `owned by the item "${owner}": a result with a figure is written on that item (get_item), not as a coded ` +
          `result; only a unit the item lacks, or a result with no figure (valueText alone, "< LOQ", coded with this ` +
          `code), goes to ${codedStream}, never to a theme stream` +
          (isConsentOptIn(pack.streams, streamId)
            ? `; the item's stream is opt-in (consentOptIn): keep a result with no figure aside and tell the person, never ${codedStream}`
            : '')
      };
    }
    const stream = codedStreamFor(table, codedStream, code);
    const theme = Object.hasOwn(table.codes, code) ? table.codes[code] : undefined;
    if (theme == null) return { code, stream, why: 'no theme in the table: the residual coded stream (see the rule below)' };
    if (stream === codedStream) {
      return { code, stream, theme, why: `theme ${theme}, but ${codedStream} has no ${theme} stream beside it: the residual coded stream` };
    }
    return { code, stream, theme, why: `theme ${theme}` };
  });
}
