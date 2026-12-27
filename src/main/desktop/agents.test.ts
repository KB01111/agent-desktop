import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloud } from './cloud.ts';
import { passages } from './rag.ts';
import type { Answer } from '../../shared/chat.ts';

test('notes are chunked with overlap and prompts stay out of retrieval', () => {
  const note = { id: 'a', title: 'Title', kind: 'note' as const, body: 'a'.repeat(1150) + 'end' };
  const result = passages([note, { ...note, kind: 'prompt' }]);
  assert.equal(result.length, 2);
  assert.equal(result[1].text, 'a'.repeat(150) + 'end');
  assert.deepEqual(passages([]), []);
});

test('cloud restricts tokens to the chosen origin, scopes workspace chats and sends only the current turn', async () => {
  const calls: string[] = [];
  const hub = createCloud(async (url, options) => {
    assert.equal(options?.redirect, 'error');
    const target = String(url);
    calls.push(target);
    if (target.endsWith('/turns')) {
      const body = JSON.parse(String(options?.body));
      assert.equal(body.prompt, 'Current question');
      assert.ok(!JSON.stringify(body).includes('Private note'));
      return Response.json({ turn: { id: 'test' } });
    }
    if (target.endsWith('/turns/test'))
      return Response.json({ turn: { status: 'completed', output: 'Response' } });
    return Response.json({
      workspaces: [
        {
          id: 'one',
          ownerId: 'owner',
          state: 'running',
          name: 'Sandbox',
          provider: 'mock',
          agentKind: 'codex',
        },
      ],
    });
  });
  const token = 'test-token';
  await assert.rejects(hub.manage('cloud.connect', { origin: 'http://example.org', token }));
  assert.equal(calls.length, 0);
  const state = await hub.manage('cloud.connect', { origin: 'https://example.org', token });
  assert.ok(!JSON.stringify(state).includes(token));
  const answer: Answer = { agent: state.agents[0], text: '' };
  await hub.run(
    [
      { role: 'user', content: 'Private note' },
      { role: 'user', content: 'Current question' },
    ],
    answer,
    new AbortController().signal,
  );
  assert.equal(answer.text, 'Response');
  const other = await hub.manage('cloud.connect', { origin: 'https://example.net', token });
  assert.notEqual(other.agents[0].id, answer.agent.id);
  await assert.rejects(hub.run([], answer, new AbortController().signal));
  await hub.manage('cloud.disconnect', {});
  assert.deepEqual(hub.status().agents, []);
});
