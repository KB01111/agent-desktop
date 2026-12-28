import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Answer, Message } from '../../shared/chat.ts';
import { desktopActions, type ActionDialog } from './actions.ts';
import { pi } from './pi.ts';
import { quickQuestion } from './gemini.ts';
import { searchAnswer } from './results.ts';
import { profile, runFreefall, windowsEnv, windowsSnapshot, type Profile } from './windows.ts';

type Request = {
  id: number;
  mode: string;
  text: string;
  image?: string;
  context?: string;
  profile: Profile;
};

export async function answerQuestion(
  r: Request,
  history: Message[],
  directory: string,
  dialog: ActionDialog,
  signal: AbortSignal,
) {
  if (r.mode === 'Search') return searchAnswer(r.text, signal);
  if (r.mode === 'Gemini') {
    const context = r.context === 'Windows MCP' ? await windowsSnapshot(signal) : undefined;
    signal.throwIfAborted();
    return {
      text: await quickQuestion(
        JSON.stringify({ history, desktopText: context, question: r.text }),
        r.image,
        signal,
      ),
    };
  }
  const p = profile(r.profile);
  if (r.mode === 'Preview' || r.mode === 'Live')
    return { text: await runFreefall(p, r.text, r.mode === 'Live', signal) };
  if (r.mode !== 'Pi') throw Error('Unknown mode.');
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
    desktopActions(dialog, answer, signal, {}, p),
    p,
  );
  return { text: answer.text };
}

export function startCompanion(directory: string, dialog: ActionDialog, packaged: boolean) {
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
  let pending: AbortController | undefined;
  let history: Message[] = [],
    previous = '';
  let closed = false;
  const cancel = () => {
    pending?.abort();
    pending = undefined;
  };
  const stop = () => {
    closed = true;
    cancel();
    child.stdin.end();
  };
  child.once('error', stop);
  child.once('exit', stop);
  child.stdin.on('error', () => {
    closed = true;
    cancel();
  });
  const send = (msg: object) => !closed && child.stdin.write(JSON.stringify(msg) + '\n');
  createInterface({ input: child.stdout }).on('line', async (line) => {
    let r: Request;
    try {
      r = JSON.parse(line);
    } catch {
      return;
    }
    cancel();
    if (r.mode === 'Reset') {
      history = [];
      return;
    }
    if (r.mode === 'Cancel') return;
    if (r.mode !== previous) history = [];
    previous = r.mode;
    const job = (pending = new AbortController());
    const timeout = setTimeout(
      () => job.abort(),
      r.mode === 'Gemini' || r.mode === 'Search' ? 150000 : 600000,
    );
    try {
      const result = await answerQuestion(r, history, directory, dialog, job.signal);
      job.signal.throwIfAborted();
      if (r.mode === 'Gemini' || r.mode === 'Pi') {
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
                /^(Gemini unavailable|Freefall |Install Freefall|PiHarness |Windows MCP |Quick Question |Shorten the search|Search unavailable|Provide one short)/.test(
                  e.message,
                )
              ? e.message
              : 'Check the provider, endpoint, API key and model.',
        });
    } finally {
      clearTimeout(timeout);
      job.abort();
      if (pending === job) pending = undefined;
    }
  });
  return { show: () => send({ show: true }), stop };
}
