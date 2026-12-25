import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  PROVIDERS,
  createConfiguredProvider,
  isApprovedExternalUrl,
  observedOrigin,
  validateExternalUrl,
} from './providers.ts';

test('built-in providers use only the fixed requested official HTTPS launch roots', () => {
  assert.deepEqual(PROVIDERS.map(({ id, url, origin }) => ({ id, url, origin })), [
    { id: 'chatgpt', url: 'https://chatgpt.com/dots', origin: 'https://chatgpt.com' },
    { id: 'muse', url: 'https://muse.ai/', origin: 'https://muse.ai' },
    { id: 'grok', url: 'https://grok.com/', origin: 'https://grok.com' },
  ]);
  assert.ok(Object.isFrozen(PROVIDERS));
  assert.ok(PROVIDERS.every(Object.isFrozen));
});

test('custom providers require explicit validated HTTPS roots and canonical origin', () => {
  const buzz = createConfiguredProvider('buzz', 'My Buzz', 'HTTPS://BuZZ.Example.COM:443/app');
  assert.equal(buzz?.url, 'https://buzz.example.com/app');
  assert.equal(buzz?.origin, 'https://buzz.example.com');
  assert.equal(buzz?.name, 'My Buzz');
  assert.equal(createConfiguredProvider('custom', 'Local agent', 'https://localhost:8443')?.url, 'https://localhost:8443/');
  assert.equal(createConfiguredProvider('custom', 'LAN agent', 'https://192.168.1.2:8443/app')?.origin, 'https://192.168.1.2:8443');
  assert.equal(createConfiguredProvider('custom', '', 'https://example.com/'), null);
  assert.equal(createConfiguredProvider('custom', 'Bad\u202ename', 'https://example.com/'), null);
  assert.equal(createConfiguredProvider('custom', 'x'.repeat(65), 'https://example.com/'), null);
  assert.equal(createConfiguredProvider('custom', 'Not a link', { href: 'https://example.com' }), null);
});

test('launch validation rejects schemes, credentials, malformed hosts, ambiguous paths and auth-bearing query/fragment', () => {
  const invalid = [
    null, undefined, {}, 123, '', '/path', '//chatgpt.com/dots',
    'http://chatgpt.com/dots', 'javascript:alert(1)', 'file:///C:/Users/foo', 'data:text/html,hi',
    'https:chatgpt.com/dots', 'https:///chatgpt.com/dots',
    'https://chatgpt.com@evil.example/dots', 'https://user:pass@chatgpt.com/dots',
    'https://@chatgpt.com/dots', 'https://chatgpt.com\\@evil.example/dots',
    'https://chatgpt.com%2Fevil.example/dots', 'https://chatgpt.com%00/dots',
    'https://chatgpt.com./dots', 'https://.chatgpt.com/dots', 'https://chatgpt..com/dots',
    'https://-evil.example/', 'https://evil-.example/', 'https://evil.example:0/',
    'https://evil.example:65536/', 'https://evil.example:00443/', 'https://evil.example:/',
    'https://evil.example:abc/', 'https://127.1/', 'https://0x7f000001/', 'https://0177.0.0.1/',
    'https://256.0.0.1/', 'https://evil.10/', 'https://foo.0xff/',
    'https://chatgpt.com/dots?token=secret', 'https://chatgpt.com/dots#credential',
    'https://chatgpt.com/dots?', 'https://chatgpt.com/dots#', 'https://chatgpt.com/%2e%2e/',
    'https://chatgpt.com/a/../dots', 'https://chatgpt.com/./dots', 'https://chatgpt.com/a%2Fb',
    ' https://chatgpt.com/dots', 'https://chatgpt.com/dots ', 'https://chatgpt.com/\nfoo',
    'https://chаtgpt.com/dots', 'https://example.com/' + 'a'.repeat(2048),
  ];
  for (const value of invalid) assert.equal(validateExternalUrl(value), null, String(value));
});

test('external browser fallback permits only exact canonical explicitly approved registry URLs', () => {
  const custom = createConfiguredProvider('custom', 'User site', 'https://agent.example.com/app');
  assert.ok(custom);
  const allowed = [...PROVIDERS, custom];
  assert.equal(isApprovedExternalUrl('HTTPS://CHATGPT.COM:443/dots', allowed), true);
  assert.equal(isApprovedExternalUrl('https://agent.example.com/app', allowed), true);
  for (const value of [
    'https://chatgpt.com/', 'https://chatgpt.com/dots/other', 'https://chatgpt.com.evil.example/dots',
    'https://chatgpt.com:8443/dots', 'https://agent.example.com/other', 'https://other.example.com/',
    'https://chatgpt.com/dots?redirect=evil', 'javascript:alert(1)',
  ]) assert.equal(isApprovedExternalUrl(value, allowed), false, value);
});

test('navigation observations show only the actual HTTPS origin, never query or path credentials', () => {
  assert.equal(observedOrigin('https://chatgpt.com/auth/callback?token=secret#code'), 'https://chatgpt.com');
  assert.equal(observedOrigin('https://chatgpt.com.evil.example/auth'), 'https://chatgpt.com.evil.example');
  assert.equal(observedOrigin('https://chatgpt.com:8443/path'), 'https://chatgpt.com:8443');
  assert.equal(observedOrigin('https://auth.example.com/opaque%2Foauth?state=x'), 'https://auth.example.com');
  for (const url of ['about:blank', 'file:///tmp/x', 'http://chatgpt.com', 'https://user:pass@chatgpt.com/', 'https://chatgpt.com\\@evil.example/', 'https://chatgpt.com%2Fevil.example/', 'https://chatgpt.com\n.evil.example/']) {
    assert.equal(observedOrigin(url), null, url);
  }
});
