// Exercise the installed Freefall adapter without capturing the desktop or using a paid API.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { freefallLaunch } from '../src/main/desktop/windows.ts';

const python = process.env.AGENT_FREEFALL_PYTHON ||
  path.join(process.env.LOCALAPPDATA, 'AgentDesktop/Freefall-0.3.1/Scripts/python.exe');
const probe = `
import asyncio, io, sys
from PIL import Image
from freefall.providers import get_provider
from freefall.types import Frame, Message

async def check():
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), "blue").save(buf, "JPEG")
    frame = Frame(buf.getvalue(), 8, 8, 0)
    provider = get_provider(sys.argv[1])
    stream = provider.stream([Message("user", "Inspect")], images=[frame])
    assert "".join([chunk async for chunk in stream]) == "ok"

asyncio.run(check())
`;

for (const [model, key] of [['hosted-fixture', 'fixture-key'], ['local:7b', '']]) {
  let calls = 0;
  const server = createServer(async (req, res) => {
    calls++;
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.headers.authorization, key ? 'Bearer ' + key : undefined);
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    assert.equal(body.model, model);
    assert.match(raw, /data:image\/jpeg;base64,/);
    assert.ok(!raw.includes('fixture-key'));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/v1';
    const { env, args } = freefallLaunch({ vendor: 'openai-compatible', model, key, url }, 'Inspect', false);
    const spec = args[args.indexOf('--provider') + 1];
    await promisify(execFile)(python, ['-I', '-c', probe, spec], { env, windowsHide: true, timeout: 30000 });
    assert.equal(calls, 1);
  } finally {
    server.close();
  }
}
console.log('Freefall sent synthetic images to both selected endpoints with the expected credentials.');
