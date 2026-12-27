import test from 'node:test';
import assert from 'node:assert/strict';
import { context, streamChunk, type Agent, type Turn } from './chat.ts';
import { latestFor, titleFor, transcript, type Thread } from './chat.ts';
const muse: Agent = {
  id: 'muse-code',
  name: 'Muse Code',
  account: true,
  local: false,
  model: 'Desktop account',
};
const grok: Agent = { ...muse, name: 'Grok Build', id: 'grok-build' };
const turns: Turn[] = [
  {
    prompt: 'private',
    file: { name: 'notes.md', data: 'secret', image: false },
    answers: [{ agent: muse, text: 'Muse reply' }],
  },
  {
    prompt: 'shared prompt',
    answers: [
      { agent: muse, text: 'A' },
      { agent: grok, text: 'B' },
    ],
  },
  { prompt: 'follow up', answers: [{ agent: grok, text: '', running: true }] },
];
test('comparison isolates previous replies and attachments by default', () => {
  const messages = context(turns, grok, false);
  assert.deepEqual(
    messages.map((m) => m.content),
    ['shared prompt', 'B', 'follow up'],
  );
  assert.match(JSON.stringify(context(turns, grok, true)), /secret/);
});
test('restoring local drafts keeps personal agents isolated from coding clients', () => {
  const rows: Thread[] = [
    { id: 'one', updated: 2, turns: [], destination: 'dot', draft: { text: 'A note' } },
    { id: 'two', updated: 1, turns },
  ];
  assert.equal(titleFor(latestFor(rows, 'dot')!), 'A note');
  assert.equal(latestFor(rows, 'muse'), undefined);
  assert.equal(latestFor(rows, 'grok-build')?.id, 'two');
});
test('only visible response text enters the transcript', () => {
  assert.equal(
    streamChunk('data: {"choices":[{"delta":{"reasoning_content":"private"}}]}', false)?.text,
    '',
  );
  assert.equal(streamChunk('data: {"choices":[{"delta":{"content":"hi"}}]}', false)?.text, 'hi');
  assert.equal(streamChunk('data: [DONE]', false)?.done, true);
  assert.equal(streamChunk('{"message":{"content":"hi"},"done":false}', true)?.text, 'hi');
  assert.throws(() => streamChunk('{"error":"failure"}', true));
});

test('custom chat titles and copied conversations exclude attachment contents and unsent drafts', () => {
  const thread: Thread = {
    id: 'named',
    title: '  Project  ',
    updated: 1,
    turns: turns.slice(0, 1),
    draft: { text: 'not sent' },
  };
  assert.equal(titleFor(thread), 'Project');
  assert.equal(transcript(thread), 'You\nprivate\n\nMuse Code\nMuse reply');
  thread.title = '';
  assert.equal(titleFor(thread), 'private');
});
