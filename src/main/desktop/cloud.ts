import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Agent, Answer, Message } from '../../shared/chat.ts';

type Workspace = {
  id: string;
  name: string;
  state: string;
  ownerId: string;
  provider: string;
  agentKind: string;
};
type Session = { origin: string; token: string; workspaces: Map<string, Workspace> };
export class CloudCancellationError extends Error {
  constructor() {
    super('Cancellation not confirmed. Check the hub for a running task.');
  }
}

export function createCloud(request = fetch) {
  let current: Session | undefined;
  let generation = 0;
  async function api(session: Session, path: string, body?: object, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(30000);
    const response = await request(session.origin + '/v1/workspaces' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw Error('Hub request failed (' + response.status + ').');
    return (await response.json()) as any;
  }
  function status() {
    const agents: Agent[] = [];
    if (current)
      for (const [id, w] of current.workspaces) {
        agents.push({
          id,
          name: w.name,
          model: w.agentKind,
          local: false,
          cloud: true,
          note: w.provider + ' · ' + w.state,
        });
      }
    return { origin: current?.origin, agents };
  }
  async function manage(method: string, p: any) {
    if (method === 'cloud.disconnect') {
      generation++;
      current = undefined;
      return status();
    }
    if (method === 'cloud.status') return status();
    let session = current;
    if (method === 'cloud.connect') {
      const u = new URL(p.origin);
      if (
        (u.protocol !== 'https:' &&
          !(u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))) ||
        u.username ||
        u.password ||
        u.pathname !== '/' ||
        u.search ||
        u.hash ||
        !p.token?.trim()
      )
        throw Error();
      generation++;
      session = { origin: u.origin, token: p.token.trim(), workspaces: new Map() };
    }
    if (!session) throw Error();
    const connection = generation;
    if (method === 'cloud.create') {
      if (
        !['codex', 'claude-code', 'opencode'].includes(p.kind) ||
        typeof p.name !== 'string' ||
        !p.name.trim() ||
        p.name.length > 120
      )
        throw Error();
      await api(session, '', {
        name: p.name.trim(),
        agentKind: p.kind,
        autoStart: true,
        idleTimeoutSeconds: 900,
      });
    }
    if (method === 'cloud.pause' || method === 'cloud.wake') {
      const w = session.workspaces.get(p.id);
      if (!w) throw Error();
      await api(session, '/' + encodeURIComponent(w.id) + '/' + method.slice(6), {});
    }
    const result = await api(session, '');
    if (connection !== generation || (method !== 'cloud.connect' && session !== current))
      throw Error('Cloud connection changed.');
    const list = new Map<string, Workspace>();
    for (const w of result.workspaces as Workspace[]) {
      if (w.state === 'destroyed' || !w.ownerId || !w.id) continue;
      const id =
        'cloud/' +
        createHash('sha256')
          .update(JSON.stringify([session.origin, w.ownerId, w.id]))
          .digest('hex');
      list.set(id, w);
    }
    session.workspaces = list;
    current = session;
    return status();
  }
  async function run(messages: Message[], answer: Answer, signal: AbortSignal) {
    const session = current,
      w = session?.workspaces.get(answer.agent.id);
    if (!session || !w) throw Error('Reconnect to this workspace in Agent Cloud.');
    const prompt = messages.at(-1)?.content;
    if (!prompt || prompt.length > 100000) throw Error('Provide a message under 100,000 characters.');
    const path = '/' + encodeURIComponent(w.id) + '/turns';
    const { turn } = await api(session, path, {
      prompt,
      idempotencyKey: randomUUID(),
      notifyOnComplete: false,
    });
    const target = path + '/' + encodeURIComponent(turn.id);
    const checkActive = () => {
      signal.throwIfAborted();
      if (session !== current) throw Error('Cloud disconnected.');
    };
    try {
      while (true) {
        checkActive();
        const { turn: t } = await api(session, target, undefined, signal);
        checkActive();
        answer.text = t.output ?? '';
        if (t.status === 'completed') {
          if (!answer.text) answer.error = 'No text returned.';
          return;
        }
        if (t.status === 'cancelled' || t.status === 'failed') {
          answer.error = 'Hosted task ' + t.status + '.';
          return;
        }
        if (t.status === 'awaiting_approval')
          throw Error('This task required approval and was cancelled. Retry in your hub.');
        await delay(1200, undefined, { signal });
      }
    } catch (e) {
      try {
        await api(session, target + '/cancel', {});
      } catch {
        throw new CloudCancellationError();
      }
      throw e;
    }
  }
  return { manage, run, status };
}
