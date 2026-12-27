import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { Agent, PiSettings } from '../../shared/chat.ts';
import {
  providers,
  runtimes,
  validPort,
  type Connections,
  type Listing,
  type Provider,
} from '../../shared/models.ts';

const execute = promisify(execFile);
const filename = (directory: string) => path.join(directory, 'pi-settings.json');

function validate(p: PiSettings): PiSettings {
  if (
    typeof p.model !== 'string' ||
    typeof p.instructions !== 'string' ||
    p.instructions.length > 4000 ||
    (p.provider !== undefined && !providers.includes(p.provider))
  )
    throw Error('Invalid settings');
  const { model, instructions, provider, ports } = p;
  if (ports !== undefined && (!ports || !providers.every((key) => validPort(ports[key]))))
    throw Error('Invalid ports');
  return {
    model,
    instructions,
    ...(provider && { provider }),
    ...(ports && {
      ports: {
        ollama: ports.ollama,
        flm: ports.flm,
        lemonade: ports.lemonade,
      },
    }),
  };
}

export function preferences(directory: string): PiSettings {
  try {
    return validate(JSON.parse(fs.readFileSync(filename(directory), 'utf8')));
  } catch {
    return { model: '', instructions: '' };
  }
}

export function savePreferences(directory: string, value: PiSettings, agents: Agent[]) {
  const previous = preferences(directory);
  const p = validate({ ...previous, ...value });
  const provider = p.provider ?? 'ollama';
  if (
    p.model &&
    (p.model !== previous.model || provider !== (previous.provider ?? 'ollama')) &&
    !agents.some((a) => a.id !== 'pi' && a.provider === provider && a.model === p.model)
  )
    throw Error('Unknown model');
  const file = filename(directory);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(p));
  fs.renameSync(file + '.tmp', file);
}

export const address = (port: number) => 'http://127.0.0.1:' + port;

type RecordItem = {
  name?: string;
  id?: string;
  size?: number;
  installed?: boolean;
  downloaded?: boolean;
  cloud_provider?: string;
  remote_model?: string;
  remote_host?: string;
  labels?: string[];
  label?: string[];
  url?: string;
  recipe?: string;
  capabilities?: string[];
};

function chatModel(item: RecordItem, name: unknown): name is string {
  return (
    typeof name === 'string' &&
    !!name.trim() &&
    !/cloud|embed|rerank|whisper|transcri/i.test(name) &&
    !item.cloud_provider &&
    !item.remote_model &&
    !item.remote_host &&
    !/cloud|remote/i.test(item.recipe ?? '') &&
    !(item.labels ?? item.label ?? []).some((l) =>
      /^(embeddings?|reranking|image|classification|speech|tts|ocr|audio-generation|decision|translation|memory|speculative|transcription|realtime-transcription|cloud)$/i.test(
        l,
      ),
    ) &&
    (!item.capabilities?.length ||
      item.capabilities.includes('completion') ||
      item.capabilities.includes('chat'))
  );
}

export async function flmCatalog(): Promise<Listing[] | undefined> {
  try {
    const { stdout } = await execute('flm', ['list', '--json'], {
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 4_000_000,
    });
    const data: RecordItem[] = JSON.parse(stdout).models;
    return data.flatMap((m) => {
      if (
        !chatModel(m, m.name) ||
        !/^[a-z0-9][\w.:-]+$/i.test(m.name) ||
        !m.url?.startsWith('https://huggingface.co/')
      )
        return [];
      return [
        {
          id: m.name,
          title: m.name,
          source: m.url.slice('https://huggingface.co/'.length).split('/').slice(0, 2).join('/'),
          installed: m.installed === true,
        },
      ];
    });
  } catch {
    return undefined;
  }
}

async function probe(provider: Provider, port: number) {
  const path = provider === 'ollama' ? '/api/tags' : '/v1/models';
  const base = address(port);
  let prefix = '';
  try {
    const probePath = (url: string) =>
      fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'error' });
    let res = await probePath(base + path);
    if (provider === 'lemonade' && res.status === 404) {
      prefix = '/api';
      res = await probePath(base + prefix + path);
    }
    if (!res.ok) throw Error();
    const data = (await res.json()) as { models?: RecordItem[]; data?: RecordItem[] };
    const list = provider === 'ollama' ? data.models : data.data;
    if (!Array.isArray(list)) throw Error();
    const agents: Agent[] = [];
    for (const item of list) {
      const model = provider === 'ollama' ? item.name : item.id;
      if (!chatModel(item, model) || item.installed === false || item.downloaded === false)
        continue;
      if (agents.some((a) => a.model === model)) continue;
      agents.push({
        id: (provider === 'ollama' ? 'local/' : provider + '/') + model,
        provider,
        model,
        name: runtimes[provider].name,
        local: true,
        size: typeof item.size === 'number' ? item.size : undefined,
      });
    }
    return { connection: { port, path: prefix + '/v1', online: true }, agents };
  } catch {
    return { connection: { port, path: '/v1', online: false }, agents: [] };
  }
}

export async function discover(directory: string) {
  const config = preferences(directory);
  const env = {
    ollama: process.env.AGENT_OLLAMA_PORT,
    flm: process.env.FLM_SERVE_PORT,
    lemonade: process.env.LEMONADE_PORT,
  };
  const [results, catalog] = await Promise.all([
    Promise.all(
      providers.map((key) => {
        const port = Number(env[key]);
        return probe(key, config.ports?.[key] ?? (validPort(port) ? port : runtimes[key].port));
      }),
    ),
    flmCatalog(),
  ]);
  const connections = Object.fromEntries(
    providers.map((key, i) => [key, results[i].connection]),
  ) as Connections;
  connections.flm.cli = !!catalog;
  const found = results.flatMap((r) => r.agents);
  const provider = config.provider ?? 'ollama';
  const available = found.filter((a) => a.provider === provider);
  const preferred = config.model || (provider === 'ollama' && process.env.AGENT_PI_MODEL);
  const match = preferred
    ? available.find(
        (a) =>
          a.model === preferred || (provider === 'ollama' && a.model === preferred + ':latest'),
      )
    : available[0];
  const model = preferred || match?.model || 'No model selected';
  found.unshift({
    id: 'pi',
    name: 'Helios',
    local: true,
    provider,
    model,
    note: match
      ? undefined
      : runtimes[provider].name +
        (connections[provider].online
          ? ' model unavailable. Choose an installed model or download one.'
          : ' is offline. Check the server and port, then refresh.'),
  });
  return { agents: found, connections, catalog: catalog ?? [], preferences: config };
}

let server: ChildProcess | undefined;
export function stopLocalServer() {
  server?.kill();
  server = undefined;
}
export async function serveFlm(state: Awaited<ReturnType<typeof discover>>, model: string) {
  const { port, online } = state.connections.flm;
  if (online || server || !state.catalog.some((m) => m.installed && m.id === model)) throw Error();
  const child = spawn('flm', ['serve', model, '--host', '127.0.0.1', '--port', String(port)], {
    windowsHide: true,
    stdio: 'ignore',
  });
  server = child;
  const clear = () => {
    if (server === child) server = undefined;
  };
  child.once('error', clear);
  child.once('exit', clear);
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && server === child) {
    await delay(400);
    const result = await probe('flm', port);
    if (result.agents.some((a) => a.model === model)) return;
  }
  if (server === child) stopLocalServer();
  throw Error('Could not launch FastFlowLM');
}
