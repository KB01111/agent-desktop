import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { address, flmCatalog } from './models.ts';
import {
  installName,
  providers,
  validCheckpoint,
  type Connections,
  type Listing,
  type Provider,
  type Transfer,
} from '../../shared/models.ts';

const execute = promisify(execFile);
let current: Transfer | undefined;
let controller: AbortController | undefined;

export function stopTransfer() {
  controller?.abort();
}

export function transferStatus() {
  return { transfer: current && { ...current } };
}

async function download(job: Transfer, connections: Connections, signal: AbortSignal) {
  const { provider, model } = job;
  if (provider === 'flm') {
    await execute('flm', ['pull', model], { windowsHide: true, signal, maxBuffer: 16_000_000 });
    if (!(await flmCatalog())?.some((m) => m.id === model && m.installed))
      throw Error('Not installed');
    return;
  }
  const { port, path } = connections[provider];
  const ollama = provider === 'ollama';
  const name = installName(provider, model);
  const response = await fetch(address(port) + (ollama ? '/api' : path) + '/pull', {
    method: 'POST',
    signal,
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      ollama
        ? { model: name, stream: true }
        : {
            model_name: name,
            checkpoint: model,
            recipe: 'llamacpp',
            source: 'huggingface',
            stream: true,
          },
    ),
  });
  if (!response.ok || !response.body) throw Error();
  if (!ollama && !response.headers.get('content-type')?.includes('text/event-stream')) {
    const data = (await response.json()) as { status: string };
    if (data.status !== 'success') throw Error();
    return;
  }
  const lines = createInterface({ input: Readable.from(response.body), crlfDelay: Infinity });
  let type = '';
  for await (const line of lines) {
    if (!line.trim()) {
      type = '';
      continue;
    }
    if (!ollama && line.startsWith('event:')) {
      type = line.slice(6).trim();
      continue;
    }
    if (!ollama && !line.startsWith('data:')) continue;
    const event = JSON.parse(ollama ? line : line.slice(5));
    if (event.error || type === 'error') throw Error();
    if (event.status === 'success' || type === 'complete') return;
    const percent = ollama
      ? event.total > 0
        ? (event.completed * 100) / event.total
        : undefined
      : event.percent;
    if (Number.isFinite(percent)) job.percent = Math.max(0, Math.min(100, Math.floor(percent)));
  }
  throw Error('Interrupted download');
}

export function startTransfer(
  provider: Provider,
  model: string,
  connections: Connections,
  catalog: Listing[],
) {
  if (current?.phase === 'running') throw Error('Download in progress');
  if (!providers.includes(provider) || typeof model !== 'string') throw Error();
  if (provider === 'flm') {
    if (!catalog.some((m) => m.id === model && !m.installed))
      throw Error('Unknown FastFlowLM model');
  } else if (!validCheckpoint(model) || !connections[provider].online)
    throw Error('Invalid download');
  const job: Transfer = {
    id: randomUUID(),
    provider,
    model,
    phase: 'running',
    message: 'Downloading from Hugging Face…',
  };
  current = job;
  controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7200000)]);
  void download(job, connections, signal)
    .then(() => {
      job.phase = 'done';
      job.message = 'Downloaded. Check Installed to use this model.';
    })
    .catch(() => {
      job.phase = 'failed';
      job.message = signal.aborted
        ? 'Request stopped. The runtime may keep downloading.'
        : 'Download failed. Check the server, repository, quantization and disk space.';
    });
  return transferStatus();
}
