import { z } from 'zod';
import { apiBatch } from '../lib/apiCall.ts';
import { loadPack } from '../dataModel/pack.ts';
import { validateEvent } from '../dataModel/eventTypes.ts';
import { RESCALED_FROM_KEY, staleRescaledFromOf } from '../dataModel/rescale.ts';
import { DOCUMENTS_ROOT, filingNote } from '../dataModel/documentStreams.ts';
import { DOCUMENT_EVENT_TYPE } from './attachFile.ts';

export const updateEventInput = {
  id: z.string().min(1).describe('The event id (from get_events, or returned by create_event / import_batch).'),
  update: z.object({
    content: z.unknown().optional(),
    type: z.string().optional(),
    time: z.number().optional(),
    duration: z.number().nonnegative().optional(),
    description: z.string().optional(),
    clientData: z.record(z.string(), z.unknown()).optional(),
    tags: z.array(z.string()).optional()
  }).describe(
    'Fields to change. clientData is merged key by key: send only the keys to change; a key set to null ' +
    'is removed. Content is checked against the event type before writing. A change of content or type ' +
    'removes clientData.hdsRescaledFrom (the printed value of a rescaled lab value), which update_event never ' +
    'writes otherwise (null only).'
  )
};

export async function updateEventHandler (
  { id, update }: { id: string; update: Record<string, unknown> & { content?: unknown; type?: string } },
  { attachFile = false }: { attachFile?: boolean } = {}
): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  if (Object.keys(update).length === 0) throw new Error('Nothing to update.');
  const clientData = update.clientData as Record<string, unknown> | undefined;
  if (clientData?.[RESCALED_FROM_KEY] != null) {
    throw new Error(`Update refused, nothing written: update_event does not write clientData.${RESCALED_FROM_KEY}, ` +
      'it cannot check it against the item\'s number.rescale. Send the change without it (null removes it); a change ' +
      'of content or type removes it.');
  }
  let write = update;
  let dropped = false;
  if ('content' in update || 'type' in update || 'streamIds' in update) {
    const [cur] = await apiBatch([{ method: 'events.getOne', params: { id } }]);
    if (cur?.error) throw new Error(`Pryv events.getOne failed: ${cur.error.message ?? cur.error.id}`);
    const type = update.type ?? cur.event.type;
    const content = 'content' in update ? update.content : cur.event.content;
    const problems = validateEvent(await loadPack(), type, content, { attachFile, streamIds: cur.event.streamIds ?? [] });
    if (problems.length > 0) throw new Error(`Update refused, nothing written: ${problems.join('; ')}`);
    // PROVENANCE.md § clientData.hdsRescaledFrom: a change of type, content or item makes the printed value stale
    const stale = staleRescaledFromOf(cur.event, update);
    if (Object.keys(stale).length > 0) {
      write = { ...update, clientData: { ...(clientData ?? {}), ...stale } };
      dropped = true;
    }
  }
  const [res] = await apiBatch([{ method: 'events.update', params: { id, update: write } }]);
  if (res?.error) throw new Error(`Pryv events.update failed: ${res.error.message ?? res.error.id}`);
  const ev = res.event;
  const filing = ev?.type === DOCUMENT_EVENT_TYPE && 'content' in update && (ev.streamIds ?? [])[0] === DOCUMENTS_ROOT
    ? filingNote(await loadPack(), ev.content)
    : null;
  const rescaleNote = dropped ? ` Its printed value (clientData.${RESCALED_FROM_KEY}) was removed: the value or its unit changed.` : '';
  return {
    content: [{ type: 'text', text: `Updated event ${id}.` + rescaleNote + (filing != null ? ' ' + filing : '') }, {
      type: 'text',
      text: '```json\n' + JSON.stringify(res.event, null, 2) + '\n```'
    }]
  };
}
