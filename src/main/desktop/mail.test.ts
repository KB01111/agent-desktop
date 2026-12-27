import test from 'node:test';
import assert from 'node:assert/strict';
import { createMailbox, outgoing, replyFrom, settings } from './mail.ts';
import { createTransport } from 'nodemailer';
import { simpleParser } from 'mailparser';

const config = { owner: 'owner@gmail.com', dot: 'desk@dotmail.com', muse: 'desk@muse.ai' };
const password = 'abcdefghijklmnop';
test('connection is session-only and destination changes require a fresh selection', async () => {
  const sent: string[] = [];
  const route = createMailbox({
    verify: async () => {},
    send: async (_, m) => {
      sent.push(m.to);
    },
    check: async () => [],
  });
  assert.deepEqual(await route('mail.connect', { ...config, password }), { config });
  assert.deepEqual(await route('mail.status', {}), { config });
  for (const agent of ['dot', 'muse'] as const) {
    const draft = { owner: config.owner, agent, to: config[agent], prompt: 'Test only', id: agent };
    assert.ok('receipt' in (await route('mail.send', draft)));
    assert.ok('error' in (await route('mail.send', { ...draft, to: 'unrelated@example.org' })));
  }
  assert.deepEqual(sent, [config.dot, config.muse]);
  await route('mail.disconnect', {});
  assert.ok('error' in (await route('mail.send', {})));
});
test('mail setup rejects arbitrary addresses, injected headers and empty selections', () => {
  for (const dot of [
    'me@dotmail.com.example.com',
    'a@dotmail.com\r\nBcc: other@gmail.com',
    'me@gmail.com',
  ]) {
    assert.throws(() => settings({ ...config, dot }));
  }
  assert.throws(() => settings({ ...config, dot: '', muse: '' }));
  assert.throws(() => settings({ ...config, muse: 'me@fake.muse.ai' }));
  assert.equal(settings({ ...config, dot: 'abc@acme-001.dotmail.com' }).dot, 'abc@acme-001.dotmail.com');
});
for (const agent of ['dot', 'muse'] as const)
  test(agent + ' MIME round trip matches only the intended agent, owner and turn', async () => {
    const { message, receipt } = outgoing(config, agent, 'Test only', {
      name: 'notes.txt',
      image: false,
      data: 'My attachment',
    });
    const stream = createTransport({ streamTransport: true, buffer: true });
    const wire = await stream.sendMail(message);
    const parsed = await simpleParser(wire.message);
    assert.equal(parsed.messageId, message.messageId);
    assert.equal(parsed.attachments[0].content.toString(), 'My attachment');
    const response = await stream.sendMail({
      from: config[agent],
      to: config.owner,
      subject: 'Re: ' + message.subject,
      inReplyTo: message.messageId,
      text: 'READY\n\nOn Monday someone wrote:\n> Test only',
    });
    assert.ok(Buffer.isBuffer(response.message));
    const expected = await replyFrom(response.message, receipt);
    assert.equal(expected?.text, 'READY');
    assert.equal(await replyFrom(response.message, { ...receipt, to: 'unrelated@muse.ai' }), undefined);
    assert.equal(
      await replyFrom(response.message, { ...receipt, owner: 'stranger@gmail.com' }),
      undefined,
    );
    assert.equal(await replyFrom(response.message, { ...receipt, id: 'wrong' }), undefined);
    const followup = outgoing(config, agent, 'Next', undefined, {
      ...receipt,
      replyId: expected?.replyId,
    });
    assert.equal(followup.message.inReplyTo, expected?.replyId);
  });
