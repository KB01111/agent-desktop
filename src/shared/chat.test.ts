import test from 'node:test';
import assert from 'node:assert/strict';
import { branchThread, context, streamChunk, type Agent, type Turn } from './chat.ts';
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

test('archive hides pinned and recent chats from automatic restoration', () => {
  const thread = { id: 'a', updated: 2, pinned: true, archived: true, turns };
  const earlier = { id: 'b', updated: 1, turns };
  assert.equal(latestFor([thread, earlier], grok.id), earlier);
  thread.archived = false;
  assert.equal(latestFor([thread, earlier], grok.id), thread);
});

test('branches isolate attachments, answers, original drafts and per-chat permissions', () => {
  const agent = { ...muse, id: 'pi', local: true };
  const source: Thread = {
    id: 'original',
    updated: 1,
    destination: 'pi',
    pinned: true,
    agentMode: true,
    draft: { text: 'unsent' },
    turns: [
      {
        prompt: 'first',
        answers: [
          { agent, text: 'ok' },
          { agent: grok, text: 'secret' },
        ],
      },
      {
        prompt: 'failed',
        file: turns[0].file,
        answers: [{ agent, text: 'partial', error: 'Stopped' }],
      },
      { prompt: 'last', file: turns[0].file, answers: [{ agent, text: 'done' }] },
    ],
  };
  const edit = branchThread(source, 2, true, 'edit');
  assert.equal(edit.draft?.text, 'last');
  assert.equal(edit.turns.length, 1);
  assert.equal(edit.turns[0].answers.length, 1);
  assert.equal(edit.agentMode, undefined);
  assert.equal(edit.pinned, undefined);
  edit.draft!.file!.data = 'changed';
  edit.turns[0].answers[0].text = 'changed';
  assert.equal(source.turns[2].file?.data, 'secret');
  assert.equal(source.turns[0].answers[0].text, 'ok');
  assert.equal(source.draft?.text, 'unsent');
  const fork = branchThread(source, 0, false, 'fork');
  assert.equal(fork.turns.length, 1);
  assert.equal(fork.draft?.text, '');
  assert.throws(() => branchThread(source, 1, false, 'failed'));
  assert.throws(() => branchThread({ ...source, destination: grok.id }, 0, true, 'cloud'));
  source.turns[2].answers[0].running = true;
  assert.deepEqual(
    context(source.turns, agent, false).map((m) => m.content),
    ['first', 'ok', 'last\n\nnotes.md\nsecret'],
  );
});
