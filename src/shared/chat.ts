import type { Ports, Provider } from './models.ts';
export type Agent = {
  provider?: Provider;
  size?: number;
  id: string;
  name: string;
  model: string;
  local: boolean;
  cloud?: boolean;
  account?: boolean;
  note?: string;
};
export type Attachment = { name: string; data: string; image: boolean };
export type MailSettings = { owner: string; dot: string; muse: string };
export type MailReceipt = { owner: string; to: string; id: string; replyId?: string };
export type PiSettings = {
  provider?: Provider;
  ports?: Ports;
  model: string;
  instructions: string;
};
export type RunInfo = {
  phase: string;
  tools?: string[];
  elapsedMs: number;
  omitted?: number;
  usage?: { input: number; output: number };
};
export type Answer = {
  retryNotice?: string;
  run?: RunInfo;
  sources?: string[];
  links?: { title: string; url: string }[];
  files?: string[];
  created?: string[];
  receipt?: MailReceipt;
  agent: Agent;
  text: string;
  error?: string;
  running?: boolean;
};
export type Turn = { prompt: string; file?: Attachment; answers: Answer[] };
export type Thread = {
  id: string;
  updated: number;
  pinned?: boolean;
  archived?: boolean;
  agentMode?: boolean;
  title?: string;
  destination?: string;
  draft?: { text: string; file?: Attachment };
  turns: Turn[];
};
export type Message = { role: 'assistant' | 'user'; content: string; images?: string[] };

export function context(turns: Turn[], agent: Agent, shared: boolean): Message[] {
  const messages: Message[] = [];
  for (const turn of turns) {
    const own = turn.answers.filter((a) => a.agent.id === agent.id);
    const replies = shared ? turn.answers : own;
    if (
      !replies.some(
        (a) => (!a.error && !a.running && a.text) || (turn === turns.at(-1) && a.running),
      )
    )
      continue;
    const f = turn.file;
    messages.push({
      role: 'user',
      content: turn.prompt + (f && !f.image ? '\n\n' + f.name + '\n' + f.data : ''),
      ...(f?.image ? { images: [f.data] } : {}),
    });
    for (const a of replies)
      if (!a.error && !a.running && a.text) messages.push({ role: 'assistant', content: a.text });
  }
  return messages;
}

export function streamChunk(line: string, local: boolean) {
  if (!line.trim() || (!local && !line.startsWith('data:'))) return;
  const body = local ? line : line.slice(5).trim();
  if (body === '[DONE]') return { done: true, text: '' };
  const item = JSON.parse(body);
  if (item.error) throw new Error('Provider failed');
  return {
    done: local && item.done === true,
    text: String(local ? (item.message?.content ?? '') : (item.choices?.[0]?.delta?.content ?? '')),
  };
}

export const personal: Agent[] = [
  { id: 'dot', name: 'Dot', model: 'ChatGPT', local: false, note: 'Account unavailable' },
  { id: 'muse', name: 'Muse', model: 'Meta', local: false, note: 'Account unavailable' },
];
export function destination(t: Thread) {
  return t.destination ?? t.turns.at(-1)?.answers[0]?.agent.id ?? 'archive';
}
export function titleFor(t: Thread) {
  return (
    t.title?.trim() ||
    t.turns[0]?.prompt.trim() ||
    t.draft?.text.trim() ||
    t.draft?.file?.name ||
    'New draft'
  );
}
export function latestFor(threads: Thread[], id: string) {
  return threads.find((t) => !t.archived && destination(t) === id);
}

// Copy only the text visible in a conversation. Leave out attachments, the draft and mail metadata.
export function transcript(thread: Thread) {
  return thread.turns
    .flatMap((turn) => [
      'You\n' + turn.prompt,
      ...turn.answers
        .filter((answer) => answer.text)
        .map((answer) => answer.agent.name + '\n' + answer.text),
    ])
    .join('\n\n');
}

// Copy only this local destination's completed exchanges. Never duplicate a live job.
export function branchThread(source: Thread, index: number, edit: boolean, id: string): Thread {
  const target = destination(source);
  const selected = source.turns[index];
  if (
    !selected?.answers.some(
      (a) => a.agent.local && a.agent.id === target && (edit || (!a.running && !a.error && a.text)),
    )
  )
    throw Error('Unavailable branch point');
  const turns = source.turns.slice(0, edit ? index : index + 1).flatMap((turn) => {
    const answers = turn.answers.filter(
      (a) => a.agent.id === target && a.agent.local && !a.running && !a.error && a.text,
    );
    return answers.length ? [{ ...turn, answers }] : [];
  });
  return JSON.parse(
    JSON.stringify({
      id,
      destination: target,
      updated: Date.now(),
      turns,
      title:
        'Branch: ' +
        titleFor(source)
          .replace(/^(Branch: )+/, '')
          .slice(0, 92),
      draft: edit ? { text: selected.prompt, file: selected.file } : { text: '' },
    }),
  );
}
