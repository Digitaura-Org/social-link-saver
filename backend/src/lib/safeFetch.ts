import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Server-side fetch for user-supplied URLs (SSRF guard).
 * - only http/https, default ports
 * - hostname resolved up front; loopback, private, link-local, CGNAT, multicast
 *   and cloud metadata ranges are refused
 * - redirects followed manually, each hop re-checked, at most MAX_REDIRECTS
 */

const MAX_REDIRECTS = 2;
const MAX_BYTES = 2 * 1024 * 1024;

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedUrlError';
  }
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function isBlockedV4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  return BLOCKED_V4.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (value & mask) === (ipv4ToInt(base) & mask);
  });
}

function isBlockedV6(ip: string): boolean {
  const lower = ip.toLowerCase();
  // ::, ::1, IPv4-compatible and IPv4-mapped (::ffff:7f00:1) addresses all start with "::".
  // No public unicast address does, so refuse the whole family rather than decode each form.
  if (lower.startsWith('::')) return true;
  const first = parseInt(lower.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (lower.startsWith('64:ff9b:')) return true; // NAT64
  if (lower.startsWith('2001:db8:')) return true; // documentation
  return false;
}

export function isBlockedAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isBlockedV4(ip);
  if (family === 6) return isBlockedV6(ip);
  return true;
}

/** Throws BlockedUrlError if the URL is not a public http(s) address. */
export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedUrlError('Only http and https URLs are allowed');
  }
  if (url.username || url.password) {
    throw new BlockedUrlError('URLs with credentials are not allowed');
  }
  if (url.port && url.port !== '80' && url.port !== '443') {
    throw new BlockedUrlError('Only default ports are allowed');
  }

  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new BlockedUrlError('This address is not allowed');
  }

  const addresses = net.isIP(host)
    ? [host]
    : (await dns.lookup(host, { all: true, verbatim: true }).catch(() => [])).map((a) => a.address);

  if (addresses.length === 0) {
    throw new BlockedUrlError('Could not resolve host');
  }
  if (addresses.some(isBlockedAddress)) {
    throw new BlockedUrlError('This address is not allowed');
  }
  return url;
}

/**
 * Fetch a user-supplied URL safely. Returns the final Response with the body
 * already read as text (capped at MAX_BYTES).
 */
export async function safeFetchText(
  raw: string,
  init: { headers?: Record<string, string>; timeoutMs?: number } = {}
): Promise<{ status: number; ok: boolean; url: string; text: string }> {
  let current = raw;
  const deadline = AbortSignal.timeout(init.timeoutMs ?? 10000);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertPublicHttpUrl(current);
    const response = await fetch(url, {
      headers: init.headers,
      redirect: 'manual',
      signal: deadline,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) break;
      current = new URL(location, url).toString();
      continue;
    }

    const reader = response.body?.getReader();
    let text = '';
    if (reader) {
      const decoder = new TextDecoder();
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        text += decoder.decode(value, { stream: true });
        if (received >= MAX_BYTES) {
          await reader.cancel();
          break;
        }
      }
      text += decoder.decode();
    }
    return { status: response.status, ok: response.ok, url: url.toString(), text };
  }

  throw new BlockedUrlError('Too many redirects');
}
