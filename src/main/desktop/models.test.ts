import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { chat } from './chat.ts';
import { startTransfer, transferStatus, stopTransfer } from './downloads.ts';
import {
  gguf,
  installName,
  isInstalledName,
  validCheckpoint,
  type Connections,
} from '../../shared/models.ts';

const connections: Connections = {
  ollama: { port: 11434, online: true, path: '/v1' },
  lemonade: { port: 13305, online: true, path: '/v1' },
  flm: { port: 52625, online: true, path: '/v1' },
};

test('a late discovery returns the latest completed model list', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'desk-refresh-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = {
    directory,
    clipboard: { writeText() {} },
    dialog: { async showOpenDialog(): Promise<never> { throw Error(); } },
  };
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (!url.endsWith('/api/tags')) return Response.json({ data: [] });
    const name = ++calls === 1 ? 'old' : 'new';
    if (name === 'old') await gate;
    return Response.json({ models: [{ name }] });
  });
  const earlier = chat('pi.refresh', {}, host);
  const latest = await chat('pi.refresh', {}, host);
  release();
  const late = await earlier;
  assert.ok('agents' in latest && 'agents' in late);
  assert.equal(latest.agents[1].model, 'new');
  assert.deepEqual(late.agents, latest.agents);
});

test('separates duplicate names, filters catalog and remote entries, saves ports and routes SSE', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'desk-models-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = {
    directory,
    clipboard: { writeText() {} },
    dialog: {
      async showOpenDialog(): Promise<never> {
        throw Error();
      },
    },
  };
  const ports = { ollama: 51111, flm: 51112, lemonade: 51113 };
  writeFileSync(
    join(directory, 'pi-settings.json'),
    JSON.stringify({ model: '', instructions: 'Be brief.', ports }),
  );
  let request = '';
  const signals: AbortSignal[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, 'error');
    if (url.includes(':51113/') && url.endsWith('/models')) signals.push(init.signal!);
    if (url.endsWith('/chat/completions')) {
      request = url;
      return new Response('data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n');
    }
    if (url.endsWith('/api/tags'))
      return Response.json({
        models: [{ name: 'same' }, { name: 'hosted', remote_host: 'external' }],
      });
    if (url.endsWith(':51113/v1/models')) return new Response(null, { status: 404 });
    return Response.json({
      data: [
        { id: 'same', installed: true },
        { id: 'unavailable', installed: false },
        { id: 'remote', recipe: 'cloud' },
        { id: 'speech', labels: ['transcription'] },
        { id: 'missing', downloaded: false },
      ],
    });
  });
  const state = await chat('load', {}, host);
  assert.equal(signals.length, 2);
  assert.notEqual(signals[0], signals[1]);
  assert.ok('agents' in state);
  assert.deepEqual(
    state.agents.map((a) => a.id),
    ['pi', 'local/same', 'flm/same', 'lemonade/same'],
  );
  await chat('pi.save', { provider: 'lemonade', model: 'same' }, host);
  await assert.rejects(chat('pi.save', { ports: { ...ports, flm: 65536 } }, host));
  await assert.rejects(chat('pi.save', { provider: 'foreign' }, host));
  await chat('motion', { enabled: false }, host);
  const loaded = await chat('load', {}, host);
  assert.ok('preferences' in loaded && 'motion' in loaded);
  assert.equal(loaded.motion, false);
  assert.deepEqual(loaded.preferences, {
    ports,
    instructions: 'Be brief.',
    model: 'same',
    provider: 'lemonade',
  });
  assert.equal(loaded.agents[0].provider, 'lemonade');
  await chat(
    'start',
    { id: 'sse', agent: 'lemonade/same', messages: '[{"role":"user","content":"Hello"}]' },
    host,
  );
  await wait(25);
  const answer = await chat('poll', { id: 'sse' }, host);
  assert.ok('text' in answer && answer.text === 'hi' && !answer.running);
  assert.equal(request, 'http://127.0.0.1:51113/api/v1/chat/completions');
});

test('Hugging Face downloads use the selected runtime, verify completion and reject arbitrary input', async (t) => {
  const id = gguf[0].id;
  const iq = 'bartowski/Llama-3.2-3B-Instruct-GGUF:IQ3_M';
  for (const quantization of ['F16', 'BF16']) {
    assert.ok(validCheckpoint('owner/repo:' + quantization));
  }
  for (const invalid of [
    '../foo:q4',
    'http://evil:Q4_K_M',
    'owner/repo:Q4?x',
    'org/repo/other:Q4',
    'owner/repo:I3_M',
  ]) {
    assert.equal(validCheckpoint(invalid), false);
    assert.throws(() => startTransfer('ollama', invalid, connections, []));
  }
  assert.throws(() => startTransfer('flm', '--help', connections, []));
  const seen: [string, unknown][] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    seen.push([url, JSON.parse(String(init.body))]);
    if (seen.length === 1) return new Response('{"completed":10,"total":20}\n{"status":"success"}');
    if (seen.length === 2) return Response.json({ status: 'success' });
    return new Response('{"completed":10,"total":20}\n');
  });
  for (const [provider, checkpoint] of [['ollama', iq], ['lemonade', id], ['ollama', id]] as const) {
    startTransfer(provider, checkpoint, connections, []);
    assert.throws(() => startTransfer(provider, checkpoint, connections, []));
    await wait(25);
    assert.equal(transferStatus().transfer?.phase, seen.length === 3 ? 'failed' : 'done');
  }
  assert.deepEqual(seen[0], [
    'http://127.0.0.1:11434/api/pull',
    { model: 'hf.co/' + iq, stream: true },
  ]);
  assert.deepEqual(seen[1], [
    'http://127.0.0.1:13305/v1/pull',
    {
      model_name: installName('lemonade', id),
      checkpoint: id,
      recipe: 'llamacpp',
      source: 'huggingface',
      stream: true,
    },
  ]);
});

test('stopping an active download aborts the local request', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(Error('stopped')));
      }),
  );
  startTransfer('ollama', gguf[1].id, connections, []);
  stopTransfer();
  await wait(0);
  assert.equal(transferStatus().transfer?.phase, 'failed');
});

test('recognizes Lemonade model IDs with and without the registration namespace', () => {
  const id = 'bartowski/SmolLM2-135M-Instruct-GGUF:Q4_K_M';
  const installed = 'bartowski.SmolLM2-135M-Instruct-GGUF-Q4_K_M';
  assert.ok(isInstalledName('lemonade', id, installed));
  assert.ok(isInstalledName('lemonade', id, 'user.' + installed));
  assert.ok(!isInstalledName('lemonade', id, installed + '-other'));
  assert.ok(!isInstalledName('ollama', id, installed));
  assert.ok(isInstalledName('ollama', id, 'hf.co/' + id));
});

test('Lemonade streams progress and requires a completion event', async (t) => {
  const events =
    'event: progress\ndata: {"percent":48}\n\nevent: complete\ndata: {"percent":100}\n\n';
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(events, {
        headers: { 'Content-Type': 'text/event-stream' },
      }),
  );
  startTransfer('lemonade', gguf[1].id, connections, []);
  await wait(25);
  assert.equal(transferStatus().transfer?.phase, 'done');
  assert.equal(transferStatus().transfer?.percent, 48);
});
