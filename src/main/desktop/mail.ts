import { randomUUID } from 'node:crypto';
import type { ImapFlow } from 'imapflow';
import { runtime } from './runtime.ts';
import type { Attachment, MailReceipt, MailSettings } from '../../shared/chat.ts';

type Session = MailSettings & { password: string };
const address = /^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const dot = /^[a-z0-9.-]{1,30}@(?:[a-z0-9-]+\.)?dotmail\.com$/i;
const muse = /^[a-z0-9._-]+@muse\.ai$/i;
export function settings(input: MailSettings): MailSettings {
  const clean = (s: string) => s.trim().toLowerCase();
  const result = { owner: clean(input.owner), dot: clean(input.dot), muse: clean(input.muse) };
  if (
    !address.test(result.owner) ||
    (!result.dot && !result.muse) ||
    (result.dot && !dot.test(result.dot)) ||
    (result.muse && !muse.test(result.muse))
  )
    throw Error('Check addresses');
  return result;
}
function smtp(s: Session) {
  const { createTransport } = runtime('nodemailer') as typeof import('nodemailer');
  return createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: s.owner, pass: s.password },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 20000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}
async function inbox<T>(s: Session, read: (client: ImapFlow) => Promise<T>) {
  const { ImapFlow } = runtime('imapflow') as typeof import('imapflow');
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: s.owner, pass: s.password },
    logger: false,
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 25000,
    disableAutoIdle: true,
  });
  client.on('error', () => client.close());
  try {
    await client.connect();
    await client.mailboxOpen('INBOX', { readOnly: true });
    return await read(client);
  } finally {
    client.close();
  }
}

export function outgoing(
  config: MailSettings,
  agent: string,
  prompt: string,
  file?: Attachment,
  prior?: MailReceipt,
) {
  const to = agent === 'dot' ? config.dot : agent === 'muse' ? config.muse : '';
  if (!to || !prompt.trim() || prompt.length > 24000) throw Error('Invalid destination or body');
  if (
    file &&
    (typeof file.data !== 'string' ||
      file.data.length > 2100000 ||
      !file.name ||
      /[\r\n\\/]/.test(file.name))
  )
    throw Error('Invalid file');
  const id = randomUUID();
  const receipt: MailReceipt = { id, owner: config.owner, to };
  const parent =
    prior?.owner === config.owner &&
    prior.to === to &&
    prior.replyId &&
    /^<[^<>\s]+@[^<>\s]+>$/.test(prior.replyId)
      ? prior.replyId
      : undefined;
  return {
    receipt,
    message: {
      from: config.owner,
      to,
      messageId: '<' + id + '@agent-desktop.local>',
      subject: 'Agent Desktop [' + id + ']',
      text:
        prompt.trim() +
        '\n\nPlease reply to this email with your answer, keeping the subject unchanged.',
      ...(parent ? { inReplyTo: parent, references: [parent] } : {}),
      attachments: file
        ? [{ filename: file.name, content: Buffer.from(file.data, file.image ? 'base64' : 'utf8') }]
        : [],
    },
  };
}
export async function replyFrom(source: Buffer, r: MailReceipt) {
  const { simpleParser } = runtime('mailparser') as typeof import('mailparser');
  const mail = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true });
  const from = mail.from?.value;
  const recipients = [mail.to ?? []].flat().flatMap((v) => v.value);
  if (
    from?.length !== 1 ||
    from[0].address?.toLowerCase() !== r.to ||
    !recipients.some((v) => v.address?.toLowerCase() === r.owner)
  )
    return;
  if (
    mail.inReplyTo !== '<' + r.id + '@agent-desktop.local>' &&
    !mail.subject?.includes('[' + r.id + ']')
  )
    return;
  if (mail.headers.get('auto-submitted') === 'auto-replied') return;
  const text = mail.text?.split(/\r?\nOn [^\n]{1,600}wrote:\s*\r?\n|\r?\n> /)[0].trim();
  if (!text) return;
  return { text: text.slice(0, 60000), replyId: mail.messageId };
}
async function checkReplies(s: Session, receipts: MailReceipt[]) {
  return inbox(s, async (client) => {
    const replies = [];
    for (const r of receipts) {
      if (
        !/^[a-f0-9-]{36}$/.test(r.id) ||
        s.owner !== r.owner ||
        !r.to ||
        ![s.dot, s.muse].includes(r.to)
      )
        continue;
      const ids = await client.search(
        { from: r.to, or: [{ subject: r.id }, { header: { 'in-reply-to': r.id } }] },
        { uid: true },
      );
      if (!ids || !ids.length) continue;
      for (const uid of ids.slice(-4).reverse()) {
        const row = await client.fetchOne(
          String(uid),
          { source: { start: 0, maxLength: 1500000 }, size: true },
          { uid: true },
        );
        if (!row || !row.source || !row.size || row.size > 1500000) continue;
        const reply = await replyFrom(row.source, r);
        if (reply) {
          replies.push({ id: r.id, ...reply });
          break;
        }
      }
    }
    return replies;
  });
}
const production = {
  verify: async (s: Session) => {
    await smtp(s).verify();
    await inbox(s, async () => true);
  },
  send: async (s: Session, m: ReturnType<typeof outgoing>['message']) => {
    const result = await smtp(s).sendMail(m);
    if (!result.accepted.length) throw Error();
  },
  check: checkReplies,
};
export function createMailbox(io = production) {
  let session: Session | undefined;
  let generation = 0;
  const sending = new Set<string>();
  return async function mail(method: string, p: any) {
    if (method === 'mail.disconnect') {
      generation++;
      session = undefined;
      return {};
    }
    if (method === 'mail.status') return { config: session && settings(session) };
    if (method === 'mail.connect') {
      const current = ++generation;
      let config: MailSettings;
      try {
        config = settings(p);
      } catch {
        return { error: 'Enter your Gmail address and at least one valid Dot or Muse address.' };
      }
      const password = String(p.password || '').replace(/\s/g, '');
      if (!/^[a-zA-Z0-9]{16}$/.test(password))
        return { error: 'Use a 16-character Google app password.' };
      const candidate = { ...config, password };
      try {
        await io.verify(candidate);
      } catch {
        return { error: 'Gmail connection failed. Check your app password and IMAP access.' };
      }
      if (current !== generation) return { error: 'Connection cancelled.' };
      session = candidate;
      return { config };
    }
    const s = session;
    if (!s) return { error: 'Reconnect Gmail in Accounts & settings.' };
    if (method === 'mail.send') {
      if (sending.has(p.id)) return { error: 'Already sending.' };
      sending.add(p.id);
      try {
        const { receipt, message } = outgoing(s, p.agent, p.prompt, p.file, p.prior);
        if (receipt.to !== p.to || receipt.owner !== p.owner)
          return { error: 'Account changed. Check the recipient before sending.' };
        await io.send(s, message);
        return { receipt };
      } catch {
        return { error: 'Delivery unconfirmed. Check Gmail Sent before trying again.' };
      } finally {
        sending.delete(p.id);
      }
    }
    if (method === 'mail.check') {
      try {
        const replies = await io.check(s, p.receipts.slice(0, 12));
        return { replies: session === s ? replies : [] };
      } catch {
        return { error: 'Could not check Gmail. Reconnect or try again.' };
      }
    }
    throw Error('Unsupported mail operation');
  };
}
export const mail = createMailbox();
