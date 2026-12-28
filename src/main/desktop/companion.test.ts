import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { answerQuestion, connectCompanion } from './companion.ts';
import { profile, freefallLaunch } from './windows.ts';
import { desktopActions } from './actions.ts';
import { cards } from './results.ts';
import type { Answer } from '../../shared/chat.ts';

const sample = {
  vendor: 'openai-compatible',
  model: 'fixture',
  key: 'test-secret',
  url: 'https://example.org/v1',
};
const dialog = {
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0, checkboxChecked: false }),
};

test('opening requires a matching native visibility acknowledgement', async (t) => {
  for (const [script, expected] of [
    ['process.exit(7)', false],
    [`process.stdin.once('data', () => console.log(JSON.stringify({id: 42,shown:true})))`, false],
    [
      `process.stdin.once('data', data => console.log(JSON.stringify({id: JSON.parse(data).id,shown:true})))`,
      true,
    ],
  ] as const) {
    const child = spawn(process.execPath, ['-e', script], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    t.after(() => {
      child.kill();
    });
    const companion = connectCompanion(child, os.tmpdir());
    assert.equal(await companion.show(), expected);
    companion.stop();
    assert.equal(await companion.show(), false);
  }
});

test('explicit API key mode sends one image to the selected provider without tools', async (t) => {
  const image = 'iVBORw0KGgo=';
  const history = [{ role: 'user' as const, content: 'First question' }];
  const request = t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const body = JSON.parse(String(opts.body));
    const headers = new Headers(opts.headers);
    assert.equal(opts.redirect, 'error');
    assert.ok(!JSON.stringify(body).includes(sample.key));
    assert.equal(body.tools, undefined);
    assert.equal(body.model, sample.model);
    assert.deepEqual(body.messages[0], history[0]);
    const part = body.messages[1].content[1];
    if (url === 'https://api.anthropic.com/v1/messages') {
      assert.equal(headers.get('x-api-key'), sample.key);
      assert.equal(part.source.data, image);
      return Response.json({ content: [{ type: 'text', text: 'vision' }] });
    }
    assert.equal(url, sample.url + '/chat/completions');
    assert.equal(headers.get('authorization'), 'Bearer ' + sample.key);
    assert.equal(part.image_url.url, 'data:image/png;base64,' + image);
    return Response.json({ choices: [{ message: { content: 'vision' } }] });
  });
  for (const vendor of ['openai-compatible', 'anthropic']) {
    const result = await answerQuestion(
      { id: 1, mode: 'API key', text: 'Describe this.', image, profile: { ...sample, vendor } },
      history,
      os.tmpdir(),
      dialog,
      new AbortController().signal,
    );
    assert.equal(result.text, 'vision');
  }
  assert.equal(request.mock.callCount(), 2);
});

test('API key errors never echo raw upstream responses or try another endpoint', async (t) => {
  const request = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(sample.key, { status: 401 }),
  );
  await assert.rejects(
    answerQuestion(
      { id: 1, mode: 'API key', text: 'Hello', profile: sample },
      [],
      os.tmpdir(),
      dialog,
      new AbortController().signal,
    ),
    (error: Error) => error.message.includes('401') && !error.message.includes(sample.key),
  );
  assert.equal(request.mock.callCount(), 1);
});

test('provider validation binds presets and restricts custom endpoint credentials', () => {
  assert.equal(profile({ ...sample, vendor: 'openai' }).url, 'https://api.openai.com/v1');
  for (const url of [
    'http://example.org',
    'https://user:test@example.org',
    'https://host/?key=value',
    'file:///test',
  ])
    assert.throws(() => profile({ ...sample, url }));
  assert.throws(() => profile({ ...sample, vendor: '__proto__' }));
  assert.throws(() => profile({ ...sample, key: 'a\nb' }));
});

test('keyless compatible profiles are limited to loopback and preserve response text', async (t) => {
  const local = { ...sample, url: 'http://localhost:11434/v1', model: 'vision:7b', key: '' };
  assert.throws(() => profile({ ...sample, key: '' }));
  assert.throws(() => profile({ ...local, vendor: 'openai' }));
  const launch = freefallLaunch(local, 'inspect', false);
  assert.ok(launch.args.includes('openai-compatible:vision:7b'));
  assert.equal(launch.env.OPENAI_COMPATIBLE_API_KEY, undefined);
  assert.equal(launch.env.FREEFALL_OPENAI_COMPATIBLE_BASE_URL, local.url);
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    assert.equal(url, local.url + '/chat/completions');
    assert.equal(new Headers(opts.headers).has('authorization'), false);
    return Response.json({ choices: [{ message: { content: 'local answer' } }] });
  });
  const answer = await answerQuestion(
    { id: 1, mode: 'API key', text: 'Hello', profile: local },
    [], os.tmpdir(), dialog, new AbortController().signal,
  );
  assert.equal(answer.text, 'local answer');
});

test('Freefall switches provider credentials and model without carrying over the previous key', () => {
  for (const vendor of ['openai', 'anthropic', 'gemini', 'openrouter', 'openai-compatible']) {
    const p = { ...sample, vendor, key: 'secret-' + vendor };
    const launch = freefallLaunch(p, 'inspect', false);
    const prefix = vendor.toUpperCase().replaceAll('-', '_');
    assert.ok(launch.args.includes(vendor + ':' + p.model));
    assert.deepEqual(Object.keys(launch.env).filter(k => k.endsWith('_API_KEY')), [prefix + '_API_KEY']);
    assert.equal(launch.env[prefix + '_API_KEY'], p.key);
    assert.equal(launch.env['FREEFALL_' + prefix + '_BASE_URL'], profile(p).url);
  }
});

test('Freefall receives only its selected key in the subprocess environment and requires explicit live selection', () => {
  const dry = freefallLaunch(sample, '--live', false);
  assert.ok(dry.args.includes('--dry-run'));
  assert.ok(!dry.args.includes('--live'));
  assert.ok(dry.args.includes('--text=--live'));
  assert.ok(!dry.args.join(' ').includes(sample.key));
  assert.equal(dry.env.OPENAI_COMPATIBLE_API_KEY, sample.key);
  assert.equal(dry.env.FREEFALL_OPENAI_COMPATIBLE_BASE_URL, sample.url);
  assert.equal(dry.env.HELIOS_HARNESS_API_KEY, undefined);
  assert.equal(dry.env.FREEFALL_DATA_DIR, './data');
  assert.equal(dry.env.FREEFALL_APP_NOTES, 'false');
  assert.ok(freefallLaunch(sample, 'one task', true).args.includes('--live'));
  assert.throws(() => freefallLaunch(sample, 'delete\nmore', true));
});

test('invalid Freefall tasks are rejected before asking for approval or starting a process', async (t) => {
  const confirm = t.mock.fn(dialog.showMessageBox);
  const actions = desktopActions(
    { ...dialog, showMessageBox: confirm },
    {} as Answer,
    new AbortController().signal,
    {},
    sample,
  );
  for (const task of [null, 1, '   ', 'multi\nline', 'hidden\u202etext', 'x'.repeat(1201)]) {
    assert.deepEqual(await actions('control_desktop', { task }), {
      error: 'Use a short single-line task.',
    });
  }
  assert.equal(confirm.mock.callCount(), 0);
});

test('declining computer control or Windows context stops before launching a tool', async () => {
  const answer = { agent: { model: 'fixture' } } as Answer;
  const actions = desktopActions(dialog, answer, new AbortController().signal, {}, sample);
  assert.ok(!JSON.stringify(actions.tools).includes(sample.key));
  assert.deepEqual(await actions('control_desktop', { task: 'Open calculator' }), {
    error: 'Desktop control declined.',
  });
  if (process.platform === 'win32')
    assert.deepEqual(await actions('windows_snapshot', {}), { error: 'Windows context declined.' });
});

test('OpenUI references only real search results, with safe fallback for malformed responses', () => {
  const source = { url: 'https://example.org/', title: 'Example', excerpt: 'Result text' };
  const valid = cards('root = Answer("Summary", [Fact("Topic","Body",1)])', [source]);
  assert.equal(valid.text, 'Summary');
  assert.equal(valid.cards[0]?.url, source.url);
  for (const output of [
    'root = Answer("Fake",[Fact("Topic","Body",5)])',
    'root = OpenUrl("https://bad.example")',
    'incomplete',
  ]) {
    const fallback = cards(output, [source]);
    assert.equal(fallback.cards[0]?.body, source.excerpt);
    assert.equal(fallback.cards[0]?.url, source.url);
  }
});

test('personal Pi runs through the actual sidecar, authenticates to the selected endpoint and honors a declined Freefall task', async (t) => {
  const vision = { ...sample, vendor: 'anthropic', key: 'separate-key', model: 'vision-model' };
  let approval = '';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-profile-'));
  let count = 0;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    assert.equal(req.headers.authorization, 'Bearer ' + sample.key);
    assert.equal(req.url, '/v1/chat/completions');
    assert.ok(!raw.includes(sample.key));
    assert.ok(!raw.includes(vision.key));
    const body = JSON.parse(raw);
    assert.equal(body.model, 'fixture');
    assert.ok(body.tools.some((x: any) => x.function.name === 'control_desktop'));
    const first = count++ === 0;
    if (!first) assert.match(raw, /Desktop control declined/);
    const delta = first
      ? {
          tool_calls: [
            {
              index: 0,
              id: 'call_1',
              type: 'function',
              function: { name: 'control_desktop', arguments: '{"task":"Open calculator"}' },
            },
          ],
        }
      : { content: 'Declined' };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [chunk, finish_reason] of [
      [{ role: 'assistant', ...delta }, null],
      [{}, first ? 'tool_calls' : 'stop'],
    ]) {
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'chatcmpl-1',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'fixture',
            choices: [{ index: 0, delta: chunk, finish_reason }],
          }) +
          '\n\n',
      );
    }
    res.end('data: [DONE]\n\n');
  });
  t.after(async () => {
    server.close();
    await fs.promises.rm(dir, { force: true, recursive: true, maxRetries: 8 });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const result = await answerQuestion(
    {
      id: 1,
      mode: 'Pi',
      profile: { ...sample, url: 'http://127.0.0.1:' + address.port + '/v1' },
      freefallProfile: vision,
      text: 'Open calculator',
    },
    [],
    dir,
    {
      ...dialog,
      async confirmDesktop(_message, detail) {
        approval = detail;
        return false;
      },
    },
    AbortSignal.timeout(30000),
  );
  assert.match(approval, /vision-model at https:\/\/api\.anthropic\.com\/v1/);
  assert.ok(!approval.includes(vision.key));
  assert.equal(count, 2);
  assert.equal(result.text, 'Declined');
});
