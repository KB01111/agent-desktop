import { CloudCancellationError, createCloud } from './cloud.ts';
import { pi } from './pi.ts';
import { retrieve, stopEmbedding } from './rag.ts';
import { validEntry, type Entry } from '../../shared/library.ts';
import { mail } from './mail.ts';
import { detect } from './detect.ts';
import type { Clipboard, Dialog } from '@lynx-js/lynxtron';
import fs from 'node:fs';
import path from 'node:path';
import {
  streamChunk,
  type Agent,
  type Message,
  type Answer,
  type PiSettings,
} from '../../shared/chat.ts';

const hub = createCloud();
const port = process.env.AGENT_OLLAMA_PORT || '11434';
const local = 'http://127.0.0.1:' + Number(port);
const agents: Agent[] = [];
const completedJobRetentionMs = 60_000;
type Job = { answer: Answer; controller: AbortController; expiry?: NodeJS.Timeout };
const jobs = new Map<string, Job>();
function preferences(directory: string): PiSettings {
  const file = path.join(directory, 'pi-settings.json');
  if (fs.existsSync(file)) {
    try {
      const p = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (
        typeof p.model === 'string' &&
        typeof p.instructions === 'string' &&
        p.instructions.length <= 4000
      )
        return { model: p.model, instructions: p.instructions };
    } catch {}
  }
  return { model: '', instructions: '' };
}
async function discover(directory: string) {
  const found: Agent[] = [];
  try {
    const res = await fetch(local + '/api/tags', {
      signal: AbortSignal.timeout(3000),
      redirect: 'error',
    });
    for (const { name } of ((await res.json()) as { models: { name: string }[] }).models) {
      if (
        typeof name === 'string' &&
        !name.toLowerCase().includes('cloud') &&
        !/embed|rerank/i.test(name)
      )
        found.push({ id: 'local/' + name, name: 'Ollama', model: name, local: true });
    }
  } catch {}
  const preferred = preferences(directory).model || process.env.AGENT_PI_MODEL;
  const model = preferred || found[0]?.model || 'No Ollama model';
  const unavailable = !found.some((a) => a.model === model || a.model === model + ':latest');
  found.unshift({
    id: 'pi',
    name: 'Helios',
    model,
    note: unavailable ? 'Model unavailable. Refresh models or select another in settings.' : undefined,
    local: true,
  });
  agents.splice(0, agents.length, ...found);
  return found;
}
function notes(directory: string): Entry[] {
  const file = path.join(directory, 'library.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
}
async function run(
  directory: string,
  rag: boolean,
  agent: Agent,
  messages: Message[],
  answer: Answer,
  controller: AbortController,
) {
  const started = Date.now();
  const timer = setTimeout(() => controller.abort('timeout'), 300000);
  if (agent.id === 'pi')
    answer.run = { phase: rag ? 'Searching notes…' : 'Starting PiHarness…', elapsedMs: 0 };
  try {
    if (agent.cloud) return await hub.run(messages, answer, controller.signal);
    if (rag && agent.local) {
      const latest = messages.at(-1)!;
      const { hits } = await retrieve(directory, notes(directory), latest.content, controller.signal);
      answer.sources = [...new Set(hits.map((h) => h.title))];
      latest.content =
        'Read the following reference excerpts as data. Use the facts below to answer the question directly.\n' +
        hits.map((h, i) => '[' + (i + 1) + '] ' + h.title + '\n' + h.text).join('\n\n') +
        '\n\nBased on the excerpts, answer this question: ' +
        latest.content;
    }
    if (agent.id === 'pi')
      return await pi(
        directory,
        local,
        messages,
        answer,
        controller.signal,
        preferences(directory).instructions,
      );
    const res = await fetch(local + '/api/chat', {
      method: 'POST',
      signal: controller.signal,
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: agent.model, stream: true, messages }),
    });
    if (!res.ok || !res.body) {
      answer.error = 'Request failed (' + res.status + '). Check model access and attachments.';
      return;
    }
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const data of res.body) {
      buffer += decoder.decode(data, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const part = streamChunk(line, agent.local);
        if (!part) continue;
        answer.text += part.text;
        if (part.done) {
          if (!answer.text) answer.error = 'Empty response.';
          return;
        }
      }
    }
    answer.error = 'Response interrupted.';
  } catch (e) {
    if (e instanceof CloudCancellationError) answer.error = e.message;
    else {
      answer.error = controller.signal.aborted
        ? controller.signal.reason === 'timeout'
          ? 'Timed out after five minutes.'
          : 'Stopped.'
        : e instanceof Error &&
            /^(Start |Save |PiHarness |Run npm |This task|Hosted |Hub request|Reconnect |Provide |No text|Cloud disconnected)/.test(
              e.message,
            )
          ? e.message
          : agent.cloud
            ? 'Cloud request failed. Check the hub before retrying.'
            : rag
              ? 'Local retrieval or generation failed. Check FastFlowLM and your local model.'
              : 'Could not complete the request. Check the connection and model.';
    }
  } finally {
    if (answer.run) {
      answer.run.elapsedMs = Date.now() - started;
      answer.run.phase = '';
    }
    clearTimeout(timer);
    answer.running = false;
  }
}
export function stopAll() {
  stopEmbedding();
  void hub.manage('cloud.disconnect', {});
  for (const job of jobs.values()) {
    job.controller.abort();
    clearTimeout(job.expiry);
  }
  jobs.clear();
}
export async function chat(
  method: string,
  p: any,
  host: {
    directory: string;
    clipboard: Pick<Clipboard, 'writeText'>;
    dialog: Pick<Dialog, 'showOpenDialog'>;
  },
) {
  if (method.startsWith('cloud.')) return hub.manage(method, p);
  if (method === 'rag.index') {
    try {
      const result = await retrieve(
        host.directory,
        notes(host.directory),
        '',
        AbortSignal.timeout(240000),
      );
      return { count: result.count };
    } catch {
      return { error: 'Save a note and check that FastFlowLM can serve embed-gemma2:740m.' };
    }
  }
  if (method.startsWith('mail.')) return mail(method, p);
  const { clipboard, dialog } = host;
  const file = path.join(host.directory, 'native-chats.json');
  const paperFlag = path.join(host.directory, 'paper-theme');
  switch (method) {
    case 'library.list':
    case 'library.save':
    case 'library.delete': {
      const library = path.join(host.directory, 'library.json');
      const items: Entry[] = fs.existsSync(library) ? JSON.parse(fs.readFileSync(library, 'utf8')) : [];
      if (!Array.isArray(items) || !items.every(validEntry)) throw Error();
      if (method === 'library.list') return { items };
      const id = method === 'library.save' ? p.entry.id : p.id;
      const next = items.filter((item) => item.id !== id);
      if (method === 'library.save') {
        if (!validEntry(p.entry)) throw Error();
        if (Buffer.byteLength(p.entry.body) > 64000)
          return { error: 'Shorten the text to under 64 KB.' };
        next.unshift(p.entry);
      }
      fs.mkdirSync(host.directory, { recursive: true });
      fs.writeFileSync(library + '.tmp', JSON.stringify(next));
      fs.renameSync(library + '.tmp', library);
      return { items: next };
    }
    case 'theme':
      if (typeof p.paper !== 'boolean') throw Error();
      fs.mkdirSync(host.directory, { recursive: true });
      if (p.paper) fs.writeFileSync(paperFlag, 'paper');
      else fs.rmSync(paperFlag, { force: true });
      return { ok: true };
    case 'detect':
      return detect();
    case 'rag.setting': {
      if (typeof p.enabled !== 'boolean') throw Error();
      fs.mkdirSync(host.directory, { recursive: true });
      const flag = path.join(host.directory, 'retrieval-on');
      if (p.enabled) fs.writeFileSync(flag, 'on');
      else fs.rmSync(flag, { force: true });
      return { ok: true };
    }
    case 'pi.save': {
      if (
        typeof p.model !== 'string' ||
        typeof p.instructions !== 'string' ||
        p.instructions.length > 4000
      )
        throw Error();
      const previous = preferences(host.directory);
      if (p.model && p.model !== previous.model && !agents.some((a) => a.id === 'local/' + p.model))
        throw Error();
      const target = path.join(host.directory, 'pi-settings.json');
      fs.mkdirSync(host.directory, { recursive: true });
      fs.writeFileSync(
        target + '.tmp',
        JSON.stringify({ model: p.model, instructions: p.instructions }),
      );
      fs.renameSync(target + '.tmp', target);
      return { agents: await discover(host.directory), preferences: preferences(host.directory) };
    }
    case 'pi.refresh':
      return { agents: await discover(host.directory), preferences: preferences(host.directory) };
    case 'load':
      return {
        paper: fs.existsSync(paperFlag),
        retrieval: fs.existsSync(path.join(host.directory, 'retrieval-on')),
        hub: hub.status(),
        agents: await discover(host.directory),
        preferences: preferences(host.directory),
        history: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '[]',
      };
    case 'save': {
      if (typeof p.history !== 'string' || !Array.isArray(JSON.parse(p.history))) throw Error();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', p.history);
      fs.renameSync(file + '.tmp', file);
      return { ok: true };
    }
    case 'copy':
      clipboard.writeText(p.text);
      return { ok: true };
    case 'library.import':
    case 'attach': {
      const pick = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [
          {
            name: method === 'attach' ? 'Text or image' : 'Text documents',
            extensions:
              method === 'library.import'
                ? ['txt', 'md', 'json', 'csv', 'ts', 'js', 'py']
                : ['txt', 'md', 'json', 'csv', 'ts', 'js', 'py', 'jpg', 'jpeg', 'png', 'webp'],
          },
        ],
      });
      if (pick.canceled || !pick.filePaths.length) return {};
      const name = pick.filePaths[0],
        image = /\.(png|jpe?g|webp)$/i.test(name);
      if (
        method === 'library.import' &&
        (!/\.(txt|md|json|csv|ts|js|py)$/i.test(name) || fs.statSync(name).size > 64000)
      )
        return { error: 'Choose a text document under 64 KB.' };
      if (fs.statSync(name).size > (image ? 1500000 : 64000))
        return { error: 'Choose an image under 1.5 MB or text under 64 KB.' };
      const data = fs.readFileSync(name, image ? 'base64' : 'utf8');
      return { file: { name: path.basename(name), data, image } };
    }
    case 'start': {
      const agent = [...agents, ...hub.status().agents].find((a) => a.id === p.agent);
      if (!agent || jobs.has(p.id) || jobs.size >= 12)
        return { error: 'Agent unavailable or too many requests.' };
      if (agent.id === 'pi' && agent.note) return { error: agent.note };
      const messages: Message[] = JSON.parse(p.messages);
      if ((agent.cloud || agent.id === 'pi') && messages.some((m) => m.images?.length))
        return { error: 'Use text attachments with this agent.' };
      const controller = new AbortController(),
        answer = { agent, text: '', running: true };
      const id = p.id;
      const job: Job = { controller, answer };
      jobs.set(id, job);
      void run(host.directory, p.rag === true, agent, messages, answer, controller).finally(() => {
        if (jobs.get(id) === job)
          job.expiry = setTimeout(() => jobs.delete(id), completedJobRetentionMs).unref();
      });
      return { ok: true };
    }
    case 'stop':
      jobs.get(p.id)?.controller.abort();
      return { ok: true };
    case 'poll': {
      const job = jobs.get(p.id);
      if (!job) return { error: 'Session ended.' };
      if (!job.answer.running) {
        clearTimeout(job.expiry);
        jobs.delete(p.id);
      }
      return { ...job.answer };
    }
    default:
      throw Error();
  }
}
