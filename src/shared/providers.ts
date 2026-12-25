/** Fixed official web destinations, not credentials or private provider APIs. */
export type ProviderId = 'chatgpt' | 'muse' | 'grok' | 'buzz' | 'custom';

export interface Provider {
  readonly id: ProviderId;
  readonly name: string;
  readonly url: string;
  readonly origin: string;
  readonly description?: string;
}

export const PROVIDERS: readonly Provider[] = Object.freeze([
  Object.freeze({
    id: 'chatgpt' as const,
    name: 'ChatGPT Dot',
    url: 'https://chatgpt.com/dots',
    origin: 'https://chatgpt.com',
    description: 'Open your Dots in the official ChatGPT web app.',
  }),
  Object.freeze({
    id: 'muse' as const,
    name: 'Muse',
    url: 'https://muse.ai/',
    origin: 'https://muse.ai',
    description: 'Open the Muse web app.',
  }),
  Object.freeze({
    id: 'grok' as const,
    name: 'Grok',
    url: 'https://grok.com/',
    origin: 'https://grok.com',
    description: 'Open the official Grok web app.',
  }),
]);

interface HttpsParts {
  origin: string;
  tail: string;
}

/**
 * Deliberately conservative URL subset, portable to Lynx's non-DOM script
 * runtime as well as Node. Unlike a general URL parser it accepts only clear
 * HTTPS authority syntax, ASCII DNS hosts (including punycode), localhost or
 * canonical IPv4, and ordinary ports. It rejects ambiguous URL spellings
 * rather than letting different parsers repair them differently.
 *
 * User-configured local HTTPS is intentional, not a server-side fetch or
 * permission to bypass TLS checks. IPv6 literals and encoded authorities
 * are not part of this initial launch contract.
 */
function parseHttps(value: unknown, limit: number): HttpsParts | null {
  if (
    typeof value !== 'string' ||
    value.length > limit ||
    /[\s\u0000-\u001f\u007f-\u009f\\]/.test(value)
  ) return null;

  const match = /^https:\/\/([^/?#]+)([/?#].*)?$/i.exec(value);
  if (!match) return null;
  const authority = /^([a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?$/i.exec(match[1]);
  if (!authority) return null;
  const host = authority[1].toLowerCase();
  const port = authority[2];
  if (port && Number(port) > 65535) return null;
  if (host.length > 253) return null;

  if (/^[0-9.]+$/.test(host)) {
    // Reject the alternate IPv4 encodings that WHATWG URL can normalize.
    const octets = host.split('.');
    if (octets.length !== 4 || octets.some((octet) =>
      !/^(?:0|[1-9][0-9]{0,2})$/.test(octet) || Number(octet) > 255,
    )) return null;
  } else if (host !== 'localhost') {
    const labels = host.split('.');
    if (labels.length < 2 || labels.some((label) =>
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    )) return null;
    // A numeric/hex last component can be interpreted as an IPv4 number.
    if (!/^[a-z]/.test(labels[labels.length - 1])) return null;
  }
  return {
    origin: `https://${host}${port && port !== '443' ? `:${port}` : ''}`,
    tail: match[2] ?? '',
  };
}

/**
 * Validate an app-issued launch or explicit fallback root. Plain paths only;
 * query strings, fragments, dot segments, encoded path syntax and userinfo
 * are not supported. Never accept or log an observed OAuth redirect as a
 * launch destination. This policy does not intercept webview navigation.
 */
export function validateExternalUrl(value: unknown): string | null {
  const parts = parseHttps(value, 2048);
  if (!parts) return null;
  const path = parts.tail || '/';
  if (!/^\/[a-zA-Z0-9._~/-]*$/.test(path) || path.split('/').some((segment) => segment === '.' || segment === '..')) return null;
  return parts.origin + path;
}

/** Return display-only origin. Do not retain observed paths or query/fragment. */
export function observedOrigin(value: unknown): string | null {
  return parseHttps(value, 8192)?.origin ?? null;
}

/** Build a configured provider from explicitly user-entered name and root. */
export function createConfiguredProvider(
  id: 'buzz' | 'custom',
  name: unknown,
  value: unknown,
): Provider | null {
  if ((id !== 'buzz' && id !== 'custom') || typeof name !== 'string') return null;
  const label = name.trim();
  if (!label || label.length > 64 || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/.test(label)) return null;
  const url = validateExternalUrl(value);
  if (!url) return null;
  const origin = observedOrigin(url);
  if (!origin) return null;
  return Object.freeze({ id, name: label, url, origin });
}

/**
 * Exact root comparison, not suffix or origin-only matching. `providers`
 * must be the host-owned approved registry, never a renderer-supplied list.
 * Browser fallback should take an explicit provider ID and resolve its root
 * from that registry, not forward the current webview location.
 */
export function isApprovedExternalUrl(value: unknown, providers: readonly Provider[]): boolean {
  const url = validateExternalUrl(value);
  return url !== null && providers.some((provider) => provider.url === url);
}
