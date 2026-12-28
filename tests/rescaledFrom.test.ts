import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setApiEndpoint } from '../src/auth/session.ts';
import { updateEventHandler } from '../src/tools/updateEvent.ts';
import { staleRescaledFromOf } from '../src/dataModel/rescale.ts';
import { GUIDES } from '../src/guides/content.ts';

// data-model 4.101.0, PROVENANCE.md § clientData.hdsRescaledFrom: a change of type, content or streamIds writes
// `hdsRescaledFrom: null`; a write of other clientData keys leaves it.

const DEMO = 'https://tok123@demo.datasafe.dev/alice/';
const PACK_URL = 'https://model.datasafe.dev/pack.json';
const CHOL = 'body-blood-serum-cholesterol-total';
const pack = {
  version: '9.9.9',
  items: {
    [CHOL]: {
      streamId: CHOL,
      type: 'number',
      variations: { eventType: { options: [{ value: 'concentration/mg-dl' }, { value: 'concentration/mmol-l' }] } },
      number: { rescale: [{ from: 'g/L', to: 'concentration/mg-dl', factor: 100 }] }
    }
  },
  eventTypes: { types: { 'concentration/mg-dl': { type: 'number' }, 'concentration/mmol-l': { type: 'number' } } }
};
const rescaled = () => ({
  id: 'ev1',
  streamIds: [CHOL],
  type: 'concentration/mg-dl',
  content: 185,
  time: 1773316800,
  clientData: { sourceKey: 'healthfiles:lab:chol', hdsRescaledFrom: { value: 1.85, unit: 'g/L' } }
});

function mockCore (t: any, stored: any) {
  const updates: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL | string, init?: RequestInit) => {
    const u = String(url);
    if (u === PACK_URL) return new Response(JSON.stringify(pack), { status: 200 });
    const body = JSON.parse(String(init?.body)) as any[];
    const results = body.map((c) => {
      if (c.method === 'events.getOne') return { event: stored };
      updates.push(c.params.update);
      return { event: { ...stored, ...c.params.update } };
    });
    return new Response(JSON.stringify({ results }), { status: 200 });
  });
  return updates;
}

async function refusal (p: Promise<unknown>): Promise<string> {
  try { await p; } catch (err) { return (err as Error).message; }
  assert.fail('expected a refusal');
}

beforeEach(() => { setApiEndpoint(DEMO); });

test('[RSF1] staleRescaledFromOf: null on a change of type, content or streamIds of an event carrying the key', () => {
  const ev = rescaled();
  assert.deepEqual(staleRescaledFromOf(ev, { content: 190 }), { hdsRescaledFrom: null });
  assert.deepEqual(staleRescaledFromOf(ev, { type: 'concentration/mmol-l' }), { hdsRescaledFrom: null });
  assert.deepEqual(staleRescaledFromOf(ev, { streamIds: ['other'] }), { hdsRescaledFrom: null });
  assert.deepEqual(staleRescaledFromOf(ev, { content: 185 }), {}, 'the same value is no change');
  assert.deepEqual(staleRescaledFromOf(ev, { streamIds: [CHOL] }), {});
  assert.deepEqual(staleRescaledFromOf(ev, { time: 1773400000, clientData: { hdsFlag: 'H' } }), {}, 'time and other keys leave it');
  assert.deepEqual(staleRescaledFromOf({ ...ev, clientData: { sourceKey: 'x' } }, { content: 190 }), {}, 'no key, nothing to drop');
  assert.deepEqual(staleRescaledFromOf({ ...ev, clientData: null }, { content: 190 }), {});
});

test('[RSF2] update_event: a new content drops the key, merged with the caller\'s clientData, and says so', async (t) => {
  const updates = mockCore(t, rescaled());
  const res = await updateEventHandler({ id: 'ev1', update: { content: 190, clientData: { hdsFlag: 'H' } } });
  assert.deepEqual(updates, [{ content: 190, clientData: { hdsFlag: 'H', hdsRescaledFrom: null } }]);
  assert.match(res.content[0].text, /^Updated event ev1\. Its printed value \(clientData\.hdsRescaledFrom\) was removed/);
});

test('[RSF3] update_event: a new type drops the key; time, other clientData or the same content leave it', async (t) => {
  const updates = mockCore(t, rescaled());
  await updateEventHandler({ id: 'ev1', update: { type: 'concentration/mmol-l', content: 4.78 } });
  assert.deepEqual(updates[0], { type: 'concentration/mmol-l', content: 4.78, clientData: { hdsRescaledFrom: null } });
  for (const update of [{ time: 1773400000 }, { clientData: { hdsFlag: 'H' } }, { content: 185 }]) {
    const res = await updateEventHandler({ id: 'ev1', update });
    assert.deepEqual(updates.at(-1), update, JSON.stringify(update));
    assert.equal(res.content[0].text, 'Updated event ev1.');
  }
});

test('[RSF4] update_event: an event without the key gets none', async (t) => {
  const updates = mockCore(t, { ...rescaled(), clientData: { sourceKey: 'healthfiles:lab:chol' } });
  await updateEventHandler({ id: 'ev1', update: { content: 190 } });
  assert.deepEqual(updates, [{ content: 190 }]);
});

test('[RSF5] update_event: a non-null key is refused, nothing written; null removes it', async (t) => {
  const updates = mockCore(t, rescaled());
  const msg = await refusal(updateEventHandler({ id: 'ev1', update: { content: 190, clientData: { hdsRescaledFrom: { value: 1.9, unit: 'g/L' } } } }));
  assert.match(msg, /^Update refused, nothing written: update_event does not write clientData\.hdsRescaledFrom/);
  assert.equal(updates.length, 0);
  await updateEventHandler({ id: 'ev1', update: { clientData: { hdsRescaledFrom: null } } });
  assert.deepEqual(updates, [{ clientData: { hdsRescaledFrom: null } }]);
});

test('[RSF6] lab-report guide: rescaled values, stored decimal-shifted on the entry\'s to, with the printed value', () => {
  const guide = GUIDES['lab-report'].replace(/\s+/g, ' ');
  for (const s of ['number.rescale', 'clientData.hdsRescaledFrom', 'never a float product', 'A unit the item offers: stored as printed, no key',
    'A unit neither offered nor listed: the coded fallback', 'removes the key', 'neither offers nor rescales the printed unit']) {
    assert.ok(guide.includes(s), s);
  }
});
