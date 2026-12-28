import { test } from 'node:test';
import assert from 'node:assert/strict';

// get_lab_result_stream (B-2026-12-16-5): the stream of a coded lab result from the pack's labResultThemes table
// (data-model 4.91.0), as data-model src/labResultThemes.js codedStreamFor. Codes and streams as in data-model 4.94.0.

const pack = {
  version: '4.94.0',
  items: {
    'body-blood-serum-glucose-random': {
      streamId: 'body-blood-serum-glucose-random', eventType: 'mass-concentration/mmol-l', type: 'number',
      references: { loinc: ['2345-7'] }
    },
    'body-blood-serum-hcg': {
      streamId: 'body-blood-serum-hcg', eventType: 'concentration/iu-l', type: 'number',
      references: { loinc: ['21198-7'], loincGuard: ['2118-8'] }
    }
  },
  streams: [{ id: 'body', children: [{ id: 'body-blood', children: [
    { id: 'body-blood-serum-glucose-random' }, { id: 'body-blood-serum-hcg', consentOptIn: true }
  ] }] }],
  labResultThemes: {
    system: 'http://loinc.org',
    themes: { infection: { closed: false }, immunity: { closed: true }, drugs: { closed: false } },
    streams: {
      'body-blood-coded': { infection: 'body-blood-infection-coded', immunity: 'body-blood-immunity-coded', drugs: 'body-blood-drugs-coded' },
      'body-urine-coded': { infection: 'body-urine-infection-coded', drugs: 'body-urine-drugs-coded' },
      'body-csf-coded': { infection: 'body-csf-infection-coded' },
      'body-semen-coded': { infection: 'body-semen-infection-coded' },
      'body-stool-coded': { infection: 'body-stool-infection-coded' },
      'body-other-coded': { infection: 'body-other-infection-coded', drugs: 'body-other-drugs-coded' }
    },
    codes: { '20447-9': 'infection', '5193-8': 'immunity', '11253-2': 'drugs' }
  }
};

const mockPack = (t: any) => t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(pack), { status: 200 }));

test('get_lab_result_stream: infection, immunity, drugs and an unlisted code on blood, several at once', async (t) => {
  mockPack(t);
  const { getLabResultStreamHandler } = await import('../src/tools/getLabResultStream.ts');
  const res = await getLabResultStreamHandler({ codedStream: 'body-blood-coded', loincCodes: ['20447-9', '5193-8', '11253-2', '14338-8'] });
  const text = res.content[0].text;
  assert.match(text, /on body-blood-coded \(lab-result\/coded-v1\), from the labResultThemes table of data-model 4\.94\.0/);
  assert.match(text, /- 20447-9 → body-blood-infection-coded: theme infection\n/);
  assert.match(text, /- 5193-8 → body-blood-immunity-coded: theme immunity\n/);
  assert.match(text, /- 11253-2 → body-blood-drugs-coded: theme drugs\n/);
  assert.match(text, /- 14338-8 → body-blood-coded: no theme in the table: the residual coded stream/);
  assert.match(text, /infection \(body-blood-infection-coded\); DRUG\/TOX, its panel or DRUGDOSE → drugs \(body-blood-drugs-coded\).*never immunity/);
  assert.deepEqual(JSON.parse(res.content[1].text.replace(/^```json\n|\n```$/g, '')), [
    { code: '20447-9', stream: 'body-blood-infection-coded', theme: 'infection', why: 'theme infection' },
    { code: '5193-8', stream: 'body-blood-immunity-coded', theme: 'immunity', why: 'theme immunity' },
    { code: '11253-2', stream: 'body-blood-drugs-coded', theme: 'drugs', why: 'theme drugs' },
    { code: '14338-8', stream: 'body-blood-coded', why: 'no theme in the table: the residual coded stream (see the rule below)' }
  ]);
});

test('get_lab_result_stream: a specimen with no stream of that theme stays on the residual stream', async (t) => {
  mockPack(t);
  const { getLabResultStreamHandler } = await import('../src/tools/getLabResultStream.ts');
  const csf = (await getLabResultStreamHandler({ codedStream: 'csf', loincCodes: ['11253-2', '20447-9'] })).content[0].text;
  assert.match(csf, /- 11253-2 → body-csf-coded: theme drugs, but body-csf-coded has no drugs stream beside it: the residual coded stream/);
  assert.match(csf, /- 20447-9 → body-csf-infection-coded: theme infection/);
  assert.doesNotMatch(csf, /does not list/, 'no unlisted code, no rule');
  const urine = (await getLabResultStreamHandler({ codedStream: 'body-urine-coded', loincCodes: ['5193-8', '14338-8'] })).content[0].text;
  assert.match(urine, /- 5193-8 → body-urine-coded: theme immunity, but body-urine-coded has no immunity stream beside it/);
  const semen = (await getLabResultStreamHandler({ codedStream: 'semen', loincCodes: ['14338-8'] })).content[0].text;
  assert.match(semen, /DRUGDOSE → drugs \(body-semen-coded, which has no drugs stream\)/);
});

test('get_lab_result_stream: a code an item owns goes to the item', async (t) => {
  mockPack(t);
  const { getLabResultStreamHandler } = await import('../src/tools/getLabResultStream.ts');
  const res = await getLabResultStreamHandler({ codedStream: 'blood', loincCodes: ['2345-7', ' 2345-7'] });
  assert.match(res.content[0].text, /- 2345-7 → body-blood-serum-glucose-random: owned by the item "body-blood-serum-glucose-random": a result with a figure is written on that item/);
  assert.match(res.content[0].text, /or a result with no figure \(valueText alone, "< LOQ", coded with this code\), goes to body-blood-coded, never to a theme stream\n/);
  assert.equal(res.content[0].text.match(/- 2345-7/g)?.length, 1, 'each code once');
});

test('get_lab_result_stream: an opt-in item keeps its interim, figure-less and guarded results aside (data-model 4.104.0)', async (t) => {
  mockPack(t);
  const { getLabResultStreamHandler } = await import('../src/tools/getLabResultStream.ts');
  const res = await getLabResultStreamHandler({ codedStream: 'blood', loincCodes: ['21198-7', '2118-8', '2345-7'] });
  const text = res.content[0].text;
  assert.match(text, /- 21198-7 → body-blood-serum-hcg: owned by the opt-in item "body-blood-serum-hcg" \(consentOptIn\): .* any other \(a unit the item lacks, no figure\) is kept aside and the person told, never written to body-blood-coded nor a theme stream\n/);
  assert.match(text, /- 2118-8 → body-blood-serum-hcg: guarded by the opt-in item "body-blood-serum-hcg" \(references\.loincGuard\): .*keep the result aside/);
  assert.doesNotMatch(text.split('\n').find((l) => l.startsWith('- 2345-7')) ?? '', /opt-in/, 'only the opt-in item');
  const routes = JSON.parse(res.content[1].text.replace(/^```json\n|\n```$/g, ''));
  assert.deepEqual(routes.filter((r: { keepAside?: boolean }) => r.keepAside).map((r: { code: string }) => r.code), ['21198-7', '2118-8']);
});

test('get_lab_result_stream: not a residual coded stream is refused, naming them', async (t) => {
  mockPack(t);
  const { getLabResultStreamHandler } = await import('../src/tools/getLabResultStream.ts');
  await assert.rejects(getLabResultStreamHandler({ codedStream: 'body-blood-infection-coded', loincCodes: ['20447-9'] }),
    /^Error: Lab result themes: "body-blood-infection-coded" is not a specimen's coded stream\. Use one of: body-blood-coded, body-urine-coded, body-csf-coded, body-semen-coded, body-stool-coded, body-other-coded\.$/);
});

test('get_lab_result_stream: a pack without the table (before data-model 4.91.0) says so', async (t) => {
  mockPack(t);
  const { loadPack } = await import('../src/dataModel/pack.ts');
  const { getLabResultStreamHandler } = await import('../src/tools/getLabResultStream.ts');
  const loaded = await loadPack();
  const table = loaded.labResultThemes;
  delete loaded.labResultThemes;
  try {
    const text = (await getLabResultStreamHandler({ codedStream: 'body-blood-coded', loincCodes: ['20447-9'] })).content[0].text;
    assert.match(text, /^The loaded data model \(data-model 4\.94\.0\) has no labResultThemes table: it came with data-model 4\.91\.0/);
  } finally {
    loaded.labResultThemes = table;
  }
});

test('codedStreamFor: as data-model src/labResultThemes.js', async () => {
  const { codedStreamFor } = await import('../src/dataModel/labResultThemes.ts');
  const table = pack.labResultThemes;
  assert.equal(codedStreamFor(table, 'body-blood-coded', '20447-9'), 'body-blood-infection-coded');
  assert.equal(codedStreamFor(table, 'body-blood-coded', null), 'body-blood-coded');
  assert.equal(codedStreamFor(table, 'body-stool-coded', '5193-8'), 'body-stool-coded');
  assert.equal(codedStreamFor(table, 'body-other-coded', '11253-2'), 'body-other-drugs-coded');
  assert.equal(codedStreamFor(table, 'body-blood-coded', 'toString'), 'body-blood-coded', 'own keys only');
  assert.throws(() => codedStreamFor(table, 'body-blood-drugs-coded', '11253-2'), /"body-blood-drugs-coded" is not a specimen's coded stream/);
});

test('get_lab_result_stream is registered on every transport', async () => {
  const { buildServer } = await import('../src/server.ts');
  for (const s of [buildServer(), buildServer({ http: true, oauth: true }), buildServer({ http: true })]) {
    assert.ok('get_lab_result_stream' in (s as any)._registeredTools);
  }
});
