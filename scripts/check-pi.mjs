import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { freefallTools } from 'helios-piharness/freefall';

// Exercise the staged sidecar outside the checkout with a scripted local model.
const dir = mkdtempSync(path.join(tmpdir(), 'desktop-pi-'));
let called = false;
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  assert.ok(body.tools.some(t => t.function.name === 'freefall_tasks'));
  if (called) assert.ok(raw.includes('fixture-result'));
  const delta = called ? { content: 'verified' } : { tool_calls: [
    { index: 0, id: 'call_1', type: 'function', function: { name: 'freefall_tasks', arguments: '{}' } }
  ] };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [part, finish_reason] of [[{ role: 'assistant', ...delta }, null], [{}, called ? 'stop' : 'tool_calls']]) {
    const data = { id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1, model: 'fixture',
      choices: [{ index: 0, delta: part, finish_reason }] };
    res.write('data: ' + JSON.stringify(data) + '\n\n');
  }
  res.end('data: [DONE]\n\n');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const child = spawn(process.execPath, [path.resolve(process.argv[2])], {
  cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
  env: { HELIOS_HARNESS_DATA_DIR: dir, SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), HOME: dir },
});
const timeout = setTimeout(() => child.kill(), 30000);
const send = data => child.stdin.write(JSON.stringify(data) + '\n');
let answer;
try {
  for await (const line of createInterface({ input: child.stdout })) {
    const event = JSON.parse(line);
    if (event.type === 'ready') send({
      type: 'run', mode: 'agent', runId: 'fixture', message: 'List Freefall tasks',
      tools: freefallTools, subagents: false, thinkingLevel: 'off', modelMaxRetries: 0, maxTurns: 4,
      provider: { id: 'helios', api: 'openai-completions', modelId: 'fixture',
        baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1' },
    });
    if (event.type === 'host_tool') {
      assert.equal(event.name, 'freefall_tasks');
      called = true;
      send({ type: 'tool_result', callId: event.callId, content: 'fixture-result', isError: false });
    }
    if (event.type === 'error') throw Error(event.message);
    if (event.type === 'done') answer = event.answer;
  }
  assert.ok(called);
  assert.equal(answer, 'verified');
  console.log('Packaged Pi host tool round trip passed');
} finally {
  clearTimeout(timeout);
  child.kill();
  server.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
