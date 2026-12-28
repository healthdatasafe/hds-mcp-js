import { canonical } from '../import/refs.ts';

/**
 * `clientData.hdsRescaledFrom` (data-model 4.101.0, PROVENANCE.md § clientData.hdsRescaledFrom): the figure and the
 * unit as printed of a lab value its writer rescaled by its item's `number.rescale` (`1.85 g/L` stored as 185 mg/dL).
 * `content` wins; a reader checks the key before it shows "printed …".
 */
export const RESCALED_FROM_KEY = 'hdsRescaledFrom';

/** The fields whose change makes the key stale: the value, its unit, its item. */
const RESCALE_FIELDS = ['type', 'content', 'streamIds'] as const;

/**
 * The stale-key rule, as hds-lib `curation.staleRescaledFromOf` (2.145.0): `{ hdsRescaledFrom: null }` to merge into
 * the `clientData` of an `events.update` that changes the event's `type`, `content` or `streamIds` while it carries the
 * key (`events.update` merges `clientData` by key, so the key would otherwise survive the change), else `{}`.
 */
export function staleRescaledFromOf (event: { clientData?: Record<string, unknown> | null } & Record<string, unknown>, update: Record<string, unknown>): Record<string, null> {
  if (event?.clientData?.[RESCALED_FROM_KEY] == null) return {};
  const changed = RESCALE_FIELDS.some((f) => Object.hasOwn(update ?? {}, f) && canonical(event[f] ?? null) !== canonical(update[f] ?? null));
  return changed ? { [RESCALED_FROM_KEY]: null } : {};
}
