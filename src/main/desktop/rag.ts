import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { addAbortListener } from 'node:events';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runtime } from './runtime.ts';
import type { Entry } from '../../shared/library.ts';

const port = Number(process.env.AGENT_FLM_PORT || 51851);
const base = 'http://127.0.0.1:' + port + '/v1';
const model = 'embed-gemma2:740m';
let server: ChildProcess | undefined;
export function stopEmbedding() {
  server?.kill();
  server = undefined;
}
async function ready(signal: AbortSignal) {
  try {
    await embed(
      [{ task: 'query', text: 'ready' }],
      AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    );
    return true;
  } catch {
    return false;
  }
}
async function ensure(signal: AbortSignal) {
  if (await ready(signal)) return;
  signal.throwIfAborted();
  if (!server) {
    const child = spawn('flm', ['serve', model, '--host', '127.0.0.1', '--port', String(port)], {
      windowsHide: true,
      stdio: 'ignore',
    });
    server = child;
    const clear = () => {
      if (child === server) server = undefined;
    };
    child.once('error', clear);
    child.once('exit', clear);
  }
  for (let i = 0; i < 60 && server; i++) {
    await delay(500, undefined, { signal });
    if (await ready(signal)) return;
  }
  throw Error('Start FastFlowLM with embed-gemma2:740m on port ' + port + '.');
}
type Input = { text: string; task: 'document' | 'query'; title?: string };
async function embed(input: Input[], signal: AbortSignal) {
  const res = await fetch(base + '/embeddings', {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input, model }),
  });
  if (!res.ok) throw Error('Embedding request failed.');
  const result = (await res.json()) as { model: string; data: { index: number; embedding: number[] }[] };
  const vectors = result.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  if (
    result.model !== model ||
    vectors.length !== input.length ||
    vectors.some((v) => v.length !== 768 || !v.every(Number.isFinite))
  )
    throw Error('Unexpected FastFlowLM vectors.');
  return vectors;
}

export function passages(items: Entry[]) {
  return items
    .filter((i) => i.kind === 'note')
    .flatMap((i) => {
      const out = [];
      for (let start = 0; start < i.body.length; start += 1000) {
        out.push({ title: i.title, text: i.body.slice(start, start + 1150), id: i.id });
        if (start + 1150 >= i.body.length) break;
      }
      return out;
    });
}
let queue: Promise<unknown> = Promise.resolve();
export async function retrieve(dir: string, items: Entry[], query: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const task = queue.then(() => search(dir, items, query, signal));
  queue = task.catch(() => {});
  let abortListener: ReturnType<typeof addAbortListener> | undefined;
  try {
    return await new Promise<Awaited<typeof task>>((resolve, reject) => {
      abortListener = addAbortListener(signal, () => reject(signal.reason));
      void task.then(resolve, reject);
    });
  } finally {
    abortListener?.[Symbol.dispose]();
  }
}
async function search(dir: string, items: Entry[], query: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const chunks = passages(items);
  if (!chunks.length) throw Error('Save a note in Knowledge base first.');
  await ensure(signal);
  const lance = runtime('@lancedb/lancedb') as typeof import('@lancedb/lancedb');
  const db = await lance.connect(path.join(dir, 'lancedb'));
  const digest = createHash('sha256')
    .update(model + JSON.stringify(chunks))
    .digest('hex');
  let table;
  try {
    if ((await db.tableNames()).includes('notes')) {
      table = await db.openTable('notes');
      const first = await table.query().select(['digest']).limit(1).toArray();
      if (first[0]?.digest !== digest) {
        table.close();
        table = undefined;
      }
    }
    if (!table) {
      const rows = [];
      for (let n = 0; n < chunks.length; n += 8) {
        const vectors = await embed(
          chunks.slice(n, n + 8).map((c) => ({ task: 'document', title: c.title, text: c.text })),
          signal,
        );
        rows.push(...vectors.map((vector, i) => ({ digest, position: n + i, vector })));
      }
      table = await db.createTable('notes', rows, { mode: 'overwrite' });
    }
    if (!query.trim()) return { count: chunks.length, hits: [] };
    const [needle] = await embed([{ task: 'query', text: query.slice(0, 2000) }], signal);
    const results = await table.vectorSearch(needle).distanceType('cosine').limit(3).toArray();
    return {
      count: chunks.length,
      hits: results.filter((r) => r.digest === digest).map((r) => chunks[r.position]),
    };
  } finally {
    table?.close();
    db.close();
  }
}
