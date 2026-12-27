import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import type { Entry } from '../../shared/library.ts';
import { retrieve } from './rag.ts';

test('Stop releases a queued caller while later work still waits its turn', { timeout: 2000 }, async (t) => {
  const spawn = t.mock.method(childProcess, 'spawn', () => { throw Error('Unexpected spawn'); });
  syncBuiltinESMExports();
  t.after(() => {
    spawn.mock.restore();
    syncBuiltinESMExports();
  });
  let finishReadiness!: (value: Response) => void;
  const firstReady = new Promise<Response>((resolve) => { finishReadiness = resolve; });
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(url);
    return firstReady;
  });
  const index = new AbortController();
  const chat = new AbortController();
  const note: Entry = { id: 'note', kind: 'note', title: 'Note', body: 'Text' };
  const indexing = retrieve('', [note], '', index.signal);
  const stopped = retrieve('', [note], 'question', chat.signal);
  const next = retrieve('', [], '', new AbortController().signal);
  let nextFinished = false;
  const nextResult = assert.rejects(next, /Save a note/).then(() => { nextFinished = true; });
  chat.abort();
  await assert.rejects(stopped, { name: 'AbortError' });
  assert.equal(requests.length, 1);
  assert.equal(nextFinished, false);

  index.abort();
  finishReadiness(new Response(null, { status: 503 }));
  await assert.rejects(indexing, { name: 'AbortError' });
  await nextResult;
  assert.equal(spawn.mock.callCount(), 0);
  assert.equal(requests.length, 1);
});
