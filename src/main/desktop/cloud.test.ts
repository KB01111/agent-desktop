import assert from 'node:assert/strict';
import test from 'node:test';
import { createCloud } from './cloud.ts';

const origin = 'https://hub.example';
const workspace = {
  id: 'workspace',
  ownerId: 'owner',
  name: 'Example',
  state: 'running',
  provider: 'example',
  agentKind: 'codex',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test('a late workspace response cannot restore a disconnected session', async () => {
  const late = deferred<Response>();
  let response = Promise.resolve(Response.json({ workspaces: [workspace] }));
  const hub = createCloud(async () => response);
  const first = await hub.manage('cloud.connect', { origin, token: 'fixture' });
  assert.equal(first.agents.length, 1);
  response = late.promise;
  const refreshing = hub.manage('cloud.refresh', {});
  await hub.manage('cloud.disconnect', {});
  late.resolve(Response.json({ workspaces: [workspace] }));
  await assert.rejects(refreshing, /connection changed/);
  assert.deepEqual(hub.status(), { origin: undefined, agents: [] });
});

test('Stop and the deadline cancel a pending poll and preserve the cleanup result', { timeout: 2000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let polling = deferred<void>();
  let cleanupFails = false;
  t.mock.method(globalThis, 'fetch', async (url: string, { signal }: RequestInit) => {
    if (url.endsWith('/cancel')) {
      assert.equal(signal?.aborted, false);
      return Response.json({}, { status: cleanupFails ? 500 : 200 });
    }
    if (url.endsWith('/turns/turn')) {
      const pending = new Promise<Response>((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      polling.resolve();
      return pending;
    }
    return Response.json(url.endsWith('/turns') ? { turn: { id: 'turn' } } : { workspaces: [workspace] });
  });
  const { chat, stopAll } = await import('./chat.ts');
  t.after(stopAll);
  const host = {
    directory: '',
    clipboard: { writeText() {} },
    dialog: { showOpenDialog: async () => { throw Error(); } },
  };
  const connected = await chat('cloud.connect', { origin, token: 'fixture' }, host);
  assert.ok('agents' in connected && connected.agents?.length);
  const { agents } = connected;
  for (const deadline of [false, true]) {
    for (const fail of [false, true]) {
      cleanupFails = fail;
      polling = deferred<void>();
      const id = 'job';
      assert.deepEqual(await chat('start', {
        id, agent: agents[0].id, messages: JSON.stringify([{ role: 'user', content: 'Hello' }]),
      }, host), { ok: true });
      await polling.promise;
      if (deadline) t.mock.timers.tick(300_000);
      else await chat('stop', { id }, host);
      await new Promise<void>((resolve) => setImmediate(resolve));
      const result = await chat('poll', { id }, host);
      assert.ok('running' in result);
      assert.equal(result.running, false);
      assert.equal(
        result.error,
        cleanupFails
          ? 'Cancellation not confirmed. Check the hub for a running task.'
          : deadline
            ? 'Timed out after five minutes.'
            : 'Stopped.',
      );
    }
  }
});

test('a completed response from an old session is discarded', async () => {
  const polling = deferred<void>();
  const response = deferred<Response>();
  let cancelled = false;
  const hub = createCloud(async (url) => {
    const target = String(url);
    if (target.endsWith('/cancel')) {
      cancelled = true;
      return Response.json({});
    }
    if (target.endsWith('/turns/turn')) {
      polling.resolve();
      return response.promise;
    }
    return Response.json(target.endsWith('/turns') ? { turn: { id: 'turn' } } : { workspaces: [workspace] });
  });
  const { agents } = await hub.manage('cloud.connect', { origin, token: 'fixture' });
  const answer = { agent: agents[0], text: '', running: true };
  const run = hub.run([{ role: 'user', content: 'Hello' }], answer, new AbortController().signal);
  await polling.promise;
  await hub.manage('cloud.disconnect', {});
  response.resolve(Response.json({ turn: { status: 'completed', output: 'Stale output' } }));
  await assert.rejects(run, /Cloud disconnected/);
  assert.equal(answer.text, '');
  assert.equal(cancelled, true);
});
