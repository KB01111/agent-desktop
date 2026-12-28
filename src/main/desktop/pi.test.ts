import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chat } from './chat.ts';
import { piContext, searchNotes } from './pi.ts';

test('PiHarness preserves the latest request and drops incomplete and older turns first', () => {
  const result = piContext(
    [
      { role: 'user', content: 'old'.repeat(100) },
      { role: 'assistant', content: 'old answer' },
      { role: 'user', content: 'abandoned' },
      { role: 'user', content: 'recent' },
      { role: 'assistant', content: 'included' },
      { role: 'user', content: 'follow up' },
    ],
    100,
  );
  assert.equal(result.omitted, 1);
  assert.deepEqual(result.history, [{ user: 'recent', assistant: 'included' }]);
  assert.equal(result.message, 'follow up');
  assert.equal(piContext([{ role: 'user', content: 'entire prompt' }], 1).message, 'entire prompt');
  assert.throws(() => piContext([]));
});
test('PiHarness settings survive refresh and never silently switch a missing selection', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'desk-pi-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = {
    directory,
    clipboard: { writeText() {} },
    dialog: {
      showOpenDialog: async () => {
        throw Error();
      },
    },
  };
  let names = ['example', 'alt', 'embed-gemma', 'test-cloud'];
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ models: names.map((name) => ({ name })) }),
  );
  const loaded = await chat('load', {}, host);
  assert.ok('agents' in loaded && loaded.agents);
  assert.deepEqual(
    loaded.agents.map((a) => a.id),
    ['pi', 'local/example', 'local/alt'],
  );
  const settings = { model: 'alt', instructions: 'Use short paragraphs.' };
  await chat('pi.save', settings, host);
  await assert.rejects(chat('pi.save', { ...settings, model: 'foreign' }, host));
  await assert.rejects(chat('pi.save', { ...settings, instructions: 'x'.repeat(4001) }, host));
  names = ['example'];
  const refreshed = await chat('pi.refresh', {}, host);
  assert.ok('preferences' in refreshed);
  assert.deepEqual(refreshed.preferences, settings);
  assert.equal(refreshed.agents[0].model, 'alt');
  assert.ok(refreshed.agents[0].note);
  const start = await chat('start', { id: 'missing', agent: 'pi', messages: '[]' }, host);
  assert.ok('error' in start);
  names.push('alt');
  const restored = await chat('load', {}, host);
  assert.ok('preferences' in restored);
  assert.deepEqual(restored.preferences, settings);
  assert.equal(restored.agents[0].note, undefined);
});

test('agent search limits excerpts to relevant notes and never returns reusable prompts', () => {
  const note = {
    id: '1',
    kind: 'note' as const,
    title: 'Field',
    body: 'x'.repeat(2000) + 'Orchard' + 'y'.repeat(3000),
  };
  const hits = searchNotes(
    [{ ...note, kind: 'prompt', title: 'Private' }, ...Array(9).fill(note)],
    ' orchard ',
  );
  assert.equal(hits.length, 4);
  assert.equal(hits[0].title, 'Field');
  assert.match(hits[0].excerpt, /Orchard/);
  assert.equal(hits[0].excerpt.length, 1200);
  assert.deepEqual(searchNotes([note], 'missing'), []);
  assert.throws(() => searchNotes([note], ' '));
  assert.throws(() => searchNotes([note], 'x'.repeat(161)));
});

test('agent search locates excerpts after characters that expand in lowercase', () => {
  const note = {
    id: '1',
    kind: 'note' as const,
    title: 'Field',
    body: 'İ'.repeat(2000) + 'Orchard',
  };
  assert.deepEqual(searchNotes([note], 'orchard'), [
    { title: 'Field', excerpt: 'İ'.repeat(350) + 'Orchard' },
  ]);
});
