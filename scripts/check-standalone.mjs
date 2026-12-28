import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

// Run the standalone host outside the checkout, without credentials or network services.
const root = path.resolve(process.argv[2] || 'dist');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-test-'));
let calls = 0;
async function respond(req, res) {
  let payload = '';
  for await (const chunk of req) payload += chunk;
  assert.equal(req.headers.authorization, 'Bearer fixture-key');
  assert.equal(req.url, '/v1/chat/completions');
  const first = calls++ === 0;
  if (!first) assert.match(payload, /Desktop control declined/);
  const delta = first
    ? {
        tool_calls: [
          {
            index: 0,
            id: 'tool-1',
            type: 'function',
            function: { name: 'control_desktop', arguments: '{"task":"Test task"}' },
          },
        ],
      }
    : { content: 'Permission denied.' };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [chunk, finish_reason] of [
    [{ role: 'assistant', ...delta }, null],
    [{}, first ? 'tool_calls' : 'stop'],
  ]) {
    const data = {
      id: 'chatcmpl-demo',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'fixture',
      choices: [{ index: 0, delta: chunk, finish_reason }],
    };
    res.write('data: ' + JSON.stringify(data) + '\n\n');
  }
  res.end('data: [DONE]\n\n');
}
const failure = Promise.withResolvers();
const server = createServer((req, res) => {
  respond(req, res).catch((error) => {
    failure.reject(error);
    res.destroy();
  });
});
async function exercise(child) {
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
  let confirmed = false,
    answered = false;
  for await (const line of createInterface({ input: child.stdout })) {
    const event = JSON.parse(line);
    if (event.show) {
      send({
        id: 1,
        mode: 'Pi',
        text: 'Exercise permission handling',
        freefallProfile: {
          vendor: 'openai-compatible',
          url: 'http://localhost:11434/v1',
          model: 'vision:7b',
          key: '',
        },
        profile: {
          vendor: 'openai-compatible',
          model: 'fixture',
          url: 'http://127.0.0.1:' + server.address().port + '/v1',
          key: 'fixture-key',
        },
      });
    } else if (event.approval) {
      assert.equal(event.id, 1);
      assert.equal(event.kind, 'desktop');
      assert.match(event.message, /Test task/);
      assert.match(event.message, /vision:7b at http:\/\/localhost:11434\/v1/);
      assert.ok(!event.message.includes('fixture-key'));
      confirmed = true;
      send({ approval: event.approval, decision: '' });
    } else {
      assert.equal(event.text, 'Permission denied.');
      answered = true;
      child.stdin.end();
    }
  }
  assert.ok(confirmed && answered && calls === 2);
}
let child, closed;
try {
  await fs.mkdir(path.join(dir, 'companion'));
  await fs.mkdir(path.join(dir, 'pi'));
  for (const name of ['companion/standalone.cjs', 'pi/sidecar.mjs'])
    await fs.copyFile(path.join(root, name), path.join(dir, name));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  child = spawn(process.execPath, ['companion/standalone.cjs'], {
    cwd: dir,
    windowsHide: true,
    timeout: 30000,
    stdio: ['pipe', 'pipe', 'inherit'],
    env: {
      LOCALAPPDATA: dir,
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: dir,
      TMP: dir,
    },
  });
  closed = once(child, 'close');
  await Promise.race([Promise.all([exercise(child), closed]), failure.promise]);
  assert.equal(child.exitCode, 0);
  console.log('Isolated standalone host, Pi and Freefall approval passed.');
} finally {
  server.close();
  server.closeAllConnections();
  // Closing stdin lets the host abort Pi before we remove its working directory.
  if (child?.stdin.writable) child.stdin.end();
  await closed?.catch(() => {});
  await fs.rm(dir, { force: true, recursive: true, maxRetries: 5 });
}
