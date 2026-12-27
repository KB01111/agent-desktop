import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareDraft, type Entry } from '../../shared/library.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chat } from './chat.ts';
import { latestFor, type Thread } from '../../shared/chat.ts';

test('charcoal is the default and paper mode survives reopening', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'desk-theme-'));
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
  t.mock.method(globalThis, 'fetch', async () => ({ json: async () => ({ models: [] }) }));
  const isPaper = async () => {
    const state = await chat('load', {}, host);
    assert.ok('paper' in state);
    return state.paper;
  };
  assert.equal(await isPaper(), false);
  for (const paper of [true, false]) {
    await chat('theme', { paper }, host);
    assert.equal(await isPaper(), paper);
  }
});

test('native bridge keeps personal drafts local and rejects legacy destinations', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'desk-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = {
    directory,
    clipboard: {
      writeText() {
        throw Error();
      },
    },
    dialog: {
      showOpenDialog: async () => {
        throw Error();
      },
    },
  };
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    seen.push(url);
    return { json: async () => ({ models: [{ name: 'example' }] }) };
  });
  const rows: Thread[] = ['dot', 'muse'].map((destination, i) => ({
    destination,
    id: String(i),
    updated: i,
    turns: [],
    draft: { text: 'Draft ' + i },
  }));
  await chat('save', { history: JSON.stringify(rows) }, host);
  const result = await chat('load', {}, host);
  if (!('history' in result) || !result.history) throw Error('Missing history');
  const restored: Thread[] = JSON.parse(result.history);
  assert.equal(latestFor(restored, 'dot')?.draft?.text, 'Draft 0');
  assert.equal(latestFor(restored, 'muse')?.draft?.text, 'Draft 1');
  for (const agent of ['dot', 'muse', 'muse-code', 'grok-build', 'OPENAI', 'XAI']) {
    const result = await chat('start', { id: 'blocked', agent, messages: '[]' }, host);
    assert.ok('error' in result && result.error);
  }
  assert.equal(seen.length, 3);
  assert.ok(seen.slice(1).every((url) => /^http:\/\/127\.0\.0\.1:\d+\/v1\/models$/.test(url)));
  assert.match(seen[0], /^http:\/\/127\.0\.0\.1:\d+\/api\/tags$/);
});

test('library imports text for review, persists edits, and deletes only the selected entry', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'desk-library-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'info.md');
  writeFileSync(file, '# Reference');
  const host = {
    directory,
    clipboard: { writeText() {} },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [file] }) },
  };
  const run = (method: string, params = {}) => chat('library.' + method, params, host);
  const imported = await run('import');
  assert.ok('file' in imported && imported.file);
  assert.equal(imported.file.data, '# Reference');
  assert.deepEqual(await run('list'), { items: [] });
  const entry = { id: 'a', kind: 'note', title: 'Info', body: imported.file.data };
  await run('save', { entry });
  const prompt = { ...entry, id: 'b', kind: 'prompt' };
  await run('save', { entry: prompt });
  const edited = { ...entry, body: 'Revised' };
  await run('save', { entry: edited });
  await assert.rejects(run('save', { entry: { ...edited, body: ' ' } }));
  assert.ok('error' in (await run('save', { entry: { ...edited, body: 'é'.repeat(33000) } })));
  assert.deepEqual(await run('list'), { items: [edited, prompt] });
  await run('delete', { id: 'a' });
  assert.deepEqual(await run('list'), { items: [prompt] });
  writeFileSync(file, 'x'.repeat(64001));
  assert.ok('error' in (await run('import')));
});
test('notes attach as snapshots and prompts append without overwriting existing drafts', () => {
  const note: Entry = { id: 'a', kind: 'note', title: 'My/File', body: 'Hello' };
  const before = { text: 'Question' };
  const after = prepareDraft(note, before).draft!;
  assert.deepEqual(before, { text: 'Question' });
  assert.deepEqual(after.file, { name: 'My_File.txt', image: false, data: 'Hello' });
  assert.ok(prepareDraft(note, after).error);
  const prompt: Entry = { ...note, kind: 'prompt' };
  assert.deepEqual(prepareDraft(prompt, after).draft, {
    text: 'Question\n\nHello',
    file: after.file,
  });
  assert.ok(prepareDraft(prompt, { text: 'x'.repeat(24000) }).error);
});

test('abandoned completed jobs release their slots after the polling window', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    url.endsWith('/api/tags')
      ? Response.json({ models: [{ name: 'example' }] })
      : new Response('{"message":{"content":"Hello"},"done":true}\n'),
  );
  const host = {
    directory: '',
    clipboard: { writeText() {} },
    dialog: { showOpenDialog: async () => { throw Error(); } },
  };
  const { stopAll } = await import('./chat.ts');
  t.after(stopAll);
  await chat('pi.refresh', {}, host);
  const start = (id: string) => chat('start', { id, agent: 'local/example', messages: '[]' }, host);
  for (let i = 0; i < 12; i++) assert.deepEqual(await start(String(i)), { ok: true });
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(59_999);
  assert.ok('error' in await start('extra'));
  const collected = await chat('poll', { id: '0' }, host);
  assert.equal('text' in collected && collected.text, 'Hello');
  t.mock.timers.tick(1);
  assert.deepEqual(await chat('poll', { id: '1' }, host), { error: 'Session ended.' });
  for (let i = 0; i < 12; i++) assert.deepEqual(await start('new-' + i), { ok: true });
});
