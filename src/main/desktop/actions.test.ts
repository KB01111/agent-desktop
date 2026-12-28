import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { desktopActions, searchWeb } from './actions.ts';
import { voice } from './voice.ts';
import type { Answer } from '../../shared/chat.ts';

test('folder tools constrain reads, require approval and create exclusively', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-files-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let picks = 0,
    allow = false;
  // Windows runners can return an 8.3 alias for TEMP. The picker resolves it
  // before displaying an approval or reporting the created path.
  const resolved = fs.realpathSync.native(folder);
  const raced = path.join(resolved, 'raced.txt');
  const controller = new AbortController();
  const answer = {} as Answer;
  const run = desktopActions(
    {
      showOpenDialog: async () => {
        picks++;
        return { canceled: false, filePaths: [folder] };
      },
      showMessageBox: async (options) => {
        if ('message' in options && options.message === 'Create ' + raced + '?')
          fs.writeFileSync(raced, 'original');
        return { response: allow ? 1 : 0, checkboxChecked: false };
      },
    },
    answer,
    controller.signal,
  );
  const target = path.join(resolved, 'hello.md');
  for (const filename of [
    '..\\bad.txt',
    'C:\\bad.txt',
    'con.txt',
    'x.txt:other.md',
    'x.exe',
    '.env.txt',
    'foo/hi.md',
  ])
    assert.ok('error' in (await run('read_file', { filename })));
  assert.equal(picks, 0);
  const args = { filename: 'hello.md', content: 'Hello' };
  assert.ok('error' in (await run('create_file', args)));
  assert.equal(fs.existsSync(target), false);
  allow = true;
  assert.deepEqual(await run('create_file', args), { created: 'hello.md' });
  assert.deepEqual(await run('list_files', {}), ['hello.md']);
  assert.ok('error' in (await run('create_file', { ...args, content: 'overwrite' })));
  assert.deepEqual(await run('read_file', args), { file: 'hello.md', text: 'Hello' });
  assert.deepEqual(await run('create_file', { ...args, filename: 'raced.txt' }), {
    error: 'File already exists.',
  });
  assert.equal(fs.readFileSync(raced, 'utf8'), 'original');
  assert.deepEqual(answer.created, [target]);
  assert.equal(picks, 1);
  fs.linkSync(target, path.join(folder, 'second.txt'));
  assert.ok('error' in (await run('read_file', args)));
  controller.abort();
  await assert.rejects(run('create_file', { filename: 'another.md', content: 'never' }));
});

test('failed creation cleans up partial output and reports its path if cleanup fails', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-files-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const target = path.join(fs.realpathSync.native(folder), 'report.txt');
  const answer = {} as Answer;
  const run = desktopActions(
    {
      showOpenDialog: async () => ({ canceled: false, filePaths: [folder] }),
      showMessageBox: async () => ({ response: 1, checkboxChecked: false }),
    },
    answer,
    new AbortController().signal,
  );
  const write = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (fd: number) => {
    write(fd, 'partial');
    throw Error('Write failed');
  });
  const args = { filename: 'report.txt', content: 'full report' };
  assert.deepEqual(await run('create_file', args), { error: 'File creation failed.' });
  assert.equal(fs.existsSync(target), false);
  const unlink = t.mock.method(fs, 'unlinkSync', () => {
    throw Error('Cleanup failed');
  });
  try {
    assert.deepEqual(await run('create_file', args), {
      error: 'Creation failed. Check for incomplete output at ' + target,
    });
    assert.equal(fs.readFileSync(target, 'utf8'), 'partial');
    assert.equal(answer.created, undefined);
  } finally {
    unlink.mock.restore();
  }
});

test('web queries need approval and only return HTTP sources', async (t) => {
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    count++;
    assert.equal(url, 'https://api.tavily.com/search');
    assert.equal(JSON.parse(String(opts.body)).query, 'test');
    return Response.json({
      results: [
        { title: 'OK', content: '<b>hi</b>', url: 'https://example.com' },
        { url: 'file:///private' },
      ],
    });
  });
  const signal = new AbortController().signal;
  const run = desktopActions(
    {
      showOpenDialog: async () => {
        throw Error();
      },
      showMessageBox: async () => ({ response: 0, checkboxChecked: false }),
    },
    {} as Answer,
    signal,
  );
  assert.ok('error' in (await run('web_search', { query: 'test' })));
  assert.equal(count, 0);
  assert.deepEqual(await searchWeb('test', signal, 'fixture'), [
    { title: 'OK', url: 'https://example.com', excerpt: 'hi' },
  ]);
});

test('speech limits long read-aloud requests without starting playback', async () => {
  assert.ok('error' in (await voice('speak', 'a'.repeat(12001))));
});

test('Freefall requires opt-in and approval and never exposes the token in tools', async () => {
  const signal = new AbortController().signal;
  const dialog = {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 0, checkboxChecked: false }),
  };
  const token = 'z'.repeat(32);
  const off = desktopActions(dialog, {} as Answer, signal, { FREEFALL_MCP_TOKEN: token });
  assert.equal(off.tools.some(t => t.name.startsWith('freefall_')), false);
  await assert.rejects(off('freefall_stop', {}), /Unknown action/);
  const on = desktopActions(dialog, {} as Answer, signal, { HELIOS_FREEFALL: '1', FREEFALL_MCP_TOKEN: token });
  assert.equal(on.tools.filter(t => t.name.startsWith('freefall_')).length, 4);
  assert.ok(!JSON.stringify(on.tools).includes(token));
  assert.deepEqual(await on('freefall_task_status', { id: 42 }), { error: 'Freefall request declined.' });
});
