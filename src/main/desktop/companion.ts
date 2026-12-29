import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { Answer, Message } from '../../shared/chat.ts';
import { desktopActions, type ActionDialog } from './actions.ts';
import { pi } from './pi.ts';
import { quickQuestion } from './gemini.ts';
import { askProvider } from './ask.ts';
import { searchAnswer } from './results.ts';
import { profile, runFreefall, windowsEnv, windowsSnapshot, type Profile } from './windows.ts';

type Request = {
  id: number;
  mode: string;
  text: string;
  image?: string;
  context?: string;
  profile: Profile;
  freefallProfile?: Profile;
};

export async function answerQuestion(
  r: Request,
  history: Message[],
  directory: string,
  dialog: ActionDialog,
  signal: AbortSignal,
  onText?: (chunk: string) => void,
) {
  if (r.mode === 'Search') return searchAnswer(r.text, signal);
  if (r.mode === 'Gemini' || r.mode === 'API key') {
    const desktopText = r.context === 'Windows MCP' ? await windowsSnapshot(signal) : undefined;
    signal.throwIfAborted();
    const input = { history, desktopText, question: r.text };
    if (r.mode === 'API key')
      return { text: await askProvider(r.profile, { ...input, image: r.image }, signal) };
    return { text: await quickQuestion(JSON.stringify(input), r.image, signal, onText) };
  }
  const desktop = profile(r.freefallProfile ?? r.profile);
  if (r.mode === 'Preview' || r.mode === 'Live')
    return { text: await runFreefall(desktop, r.text, r.mode === 'Live', signal) };
  if (r.mode !== 'Pi') throw Error('Unknown mode.');
  const p = profile(r.profile);
  const answer: Answer = {
    agent: { id: 'pi', name: 'Pi', model: p.model, local: false },
    text: '',
    run: { phase: '', elapsedMs: 0 },
  };
  const url = p.vendor === 'gemini' ? p.url + '/openai' : p.url;
  await pi(
    directory,
    url,
    [...history, { role: 'user', content: r.text }],
    answer,
    signal,
    '',
    [],
    desktopActions(dialog, answer, signal, {}, desktop),
    p,
  );
  return { text: answer.text };
}

export function startCompanion(directory: string, packaged: boolean) {
  if (process.platform !== 'win32') return;
  const file = path.join(
    packaged ? path.dirname(process.execPath) : path.resolve('dist'),
    'companion',
    'QuickQuestion.exe',
  );
  if (!fs.existsSync(file)) return;
  const child = spawn(file, [directory], {
    windowsHide: true,
    env: windowsEnv(),
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  return connectCompanion(child, directory);
}

export function connectCompanion(
  child: import('node:child_process').ChildProcessByStdio<Writable, Readable, null>,
  directory: string,
) {
  const session = connectPanel(child.stdout, child.stdin, directory, () => child.kill());
  child.once('error', session.stop);
  child.once('exit', session.stop);
  return session;
}

// The panel owns Pi prompts in both modes so it can get out of the way
// before Windows MCP or Freefall looks at the user's application.
export function connectPanel(
  input: Readable,
  output: Writable,
  directory: string,
  kill?: () => void,
) {
  let pending: AbortController | undefined;
  let history: Message[] = [],
    previous = '';
  let closed = false;
  let sequence = 0;
  const opening = new Map<number, (visible: boolean) => void>();
  const cancel = () => {
    pending?.abort();
    pending = undefined;
  };
  const stop = () => {
    if (closed) return;
    closed = true;
    for (const finish of opening.values()) finish(false);
    cancel();
    output.end();
  };
  input.once('end', stop);
  input.once('error', stop);
  output.on('error', stop);
  const send = (msg: object) => {
    if (!closed) output.write(JSON.stringify(msg) + '\n');
  };
  const confirmations = new Map<number, (response: string) => void>();
  const requestApproval = (id: number, kind: string, message: string, signal: AbortSignal) => {
    signal.throwIfAborted();
    const approval = ++sequence;
    return new Promise<string>((resolve) => {
      function finish(value: string) {
        confirmations.delete(approval);
        signal.removeEventListener('abort', decline);
        resolve(value);
      }
      function decline() {
        finish('');
      }
      confirmations.set(approval, finish);
      signal.addEventListener('abort', decline, { once: true });
      send({ id, approval, kind, message });
    });
  };
  function localDialogs(id: number, signal: AbortSignal): ActionDialog {
    return {
      async confirmDesktop(message, detail) {
        const decision = await requestApproval(id, 'desktop', message + '\n\n' + detail, signal);
        signal.throwIfAborted();
        return decision === 'allow';
      },
      async showOpenDialog() {
        const selected = await requestApproval(
          id,
          'folder',
          'Choose a folder for this turn. Pi can read its text files.',
          signal,
        );
        return { canceled: !selected, filePaths: selected ? [selected] : [] };
      },
      async showMessageBox(options) {
        const allow =
          'message' in options &&
          (await requestApproval(
            id,
            'confirm',
            options.message + '\n\n' + (options.detail ?? ''),
            signal,
          )) === 'allow';
        return { response: allow ? 1 : 0, checkboxChecked: false };
      },
    };
  }
  function show() {
    if (closed) return Promise.resolve(false);
    const id = ++sequence;
    return new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => {
        stop();
        kill?.();
      }, 4500);
      opening.set(id, (visible) => {
        clearTimeout(timeout);
        opening.delete(id);
        resolve(visible);
      });
      send({ show: true, id });
    });
  }
  createInterface({ input }).on('line', async (line) => {
    let r: Request & { shown?: boolean; approval?: number; decision?: string };
    try {
      r = JSON.parse(line);
    } catch {
      return;
    }
    if (closed) return;
    if (typeof r?.approval === 'number' && typeof r.decision === 'string') {
      confirmations.get(r.approval)?.(r.decision);
      return;
    }
    if (typeof r?.shown === 'boolean') {
      opening.get(r.id)?.(r.shown);
      return;
    }
    if (!r || typeof r.mode !== 'string') return;
    cancel();
    if (r.mode === 'Reset') {
      history = [];
      return;
    }
    if (r.mode === 'Cancel') return;
    if (r.mode !== previous) history = [];
    previous = r.mode;
    const job = (pending = new AbortController());
    const short = ['Gemini', 'API key', 'Search'].includes(r.mode);
    const timeout = setTimeout(() => job.abort(), short ? 150000 : 600000);
    // Coalesce small ACP updates so the WPF dispatcher can keep up. The
    // final reply always contains the complete, validated answer.
    let delta = '';
    let flush: NodeJS.Timeout | undefined;
    function stream(chunk: string) {
      delta += chunk;
      flush ??= setTimeout(() => {
        if (pending === job && !job.signal.aborted) send({ id: r.id, delta });
        delta = '';
        flush = undefined;
      }, 65);
    }
    try {
      const result = await answerQuestion(
        r,
        history,
        directory,
        localDialogs(r.id, job.signal),
        job.signal,
        stream,
      );
      job.signal.throwIfAborted();
      if (['Gemini', 'Pi', 'API key'].includes(r.mode)) {
        history.push(
          { role: 'user', content: r.text },
          { role: 'assistant', content: result.text },
        );
        history = history.slice(-8);
        while (JSON.stringify(history).length > 24000) history.splice(0, 2);
      }
      if (pending === job) send({ id: r.id, ...result });
    } catch (e) {
      if (pending === job)
        send({
          id: r.id,
          error: job.signal.aborted
            ? 'Timed out. Try again.'
            : e instanceof Error &&
                /^(Gemini unavailable|Provider request failed|Freefall |Install Freefall|PiHarness |Windows MCP |Quick Question |Shorten the search|Search unavailable|Provide one short)/.test(
                  e.message,
                )
              ? e.message
              : 'Check the provider, endpoint, API key and model.',
        });
    } finally {
      clearTimeout(timeout);
      clearTimeout(flush);
      job.abort();
      if (pending === job) pending = undefined;
    }
  });
  return { show, stop };
}
