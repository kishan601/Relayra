import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Hostnames/IPs that must never be contacted, whatever the provider type. */
const METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata',
  '169.254.169.254',
  '100.100.100.200',
  'fd00:ec2::254',
]);

/** Expands an IPv6 address into 8 hextets (handles '::' compression). */
function expandV6(ip: string): number[] | null {
  const v = ip.toLowerCase().split('%')[0];
  if (!v.includes(':')) return null;
  const [head, tail] = v.split('::');
  const headParts = head ? head.split(':').filter((s) => s !== '') : [];
  const tailParts = tail !== undefined ? tail.split(':').filter((s) => s !== '') : [];
  const missing = 8 - headParts.length - tailParts.length;
  if (tail === undefined ? headParts.length !== 8 : missing < 0) return null;
  const parts = tail === undefined ? headParts : [...headParts, ...Array(missing).fill('0'), ...tailParts];
  if (parts.length !== 8) return null;
  const nums = parts.map((p) => parseInt(p, 16));
  return nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? nums : null;
}

/** Returns the embedded IPv4 address for IPv4-mapped IPv6 (dotted or hex form), else null. */
export function mappedV4(ip: string): string | null {
  const dotted = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted && isIP(dotted[1]) === 4) return dotted[1];
  if (isIP(ip) !== 6) return null;
  const h = expandV6(ip);
  if (!h) return null;
  const isMapped = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
  if (!isMapped) return null;
  return [h[6] >> 8, h[6] & 0xff, h[7] >> 8, h[7] & 0xff].join('.');
}

function parseV4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

/** True for addresses that are not globally routable (loopback, private, link-local, reserved...). */
export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const p = parseV4(ip);
    if (!p) return true;
    const [a, b] = p;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    if (a === 169 && b === 254) return true; // link-local + cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true; // 192.0.0.0/24, 192.0.2.0/24 docs
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast + reserved
    return false;
  }
  if (family === 6) {
    const v = ip.toLowerCase();
    const embedded = mappedV4(ip);
    if (embedded) return isPrivateIp(embedded);
    if (v === '::1' || v === '::') return true;
    if (/^f[cd][0-9a-f]{2}:/.test(v)) return true; // fc00::/7 unique local
    if (/^fe[89ab][0-9a-f]:/.test(v)) return true; // fe80::/10 link-local
    if (/^ff[0-9a-f]{2}:/.test(v)) return true; // multicast
    return false;
  }
  return true; // not an IP
}

export function isMetadataAddress(ip: string): boolean {
  const v = ip.toLowerCase();
  if (METADATA_HOSTS.has(v)) return true;
  if (isIP(v) === 4) return v === '169.254.169.254' || v === '100.100.100.200';
  if (isIP(v) === 6) {
    if (v === 'fd00:ec2::254') return true;
    const embedded = mappedV4(ip);
    if (embedded) return isMetadataAddress(embedded);
  }
  return false;
}

export interface UrlValidation {
  ok: boolean;
  reason?: string;
  hostname?: string;
  addresses?: string[];
}

/**
 * SSRF-aware validation of a configurable provider endpoint.
 * - Only http/https, no embedded credentials.
 * - Resolves DNS and checks EVERY address (IPv4, IPv6, IPv4-mapped).
 * - Cloud metadata addresses are always rejected.
 * - Private/loopback/link-local targets are allowed only for the LM Studio type
 *   (a local/LAN inference server) or when the hostname is explicitly allow-listed.
 * - Non-LM-Studio endpoints must use https.
 * DNS rebinding is mitigated by re-validating periodically (provider cache TTL) and by
 * disabling redirects in the adapter; it is not fully eliminated (documented).
 */
export async function validateProviderUrl(
  type: 'nvidia' | 'lmstudio' | 'custom',
  rawUrl: string,
  allowedHosts: string[] = [],
): Promise<UrlValidation> {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return { ok: false, reason: 'invalid URL' }; }
  if (!['http:', 'https:'].includes(url.protocol)) return { ok: false, reason: 'only http/https allowed' };
  if (url.username || url.password) return { ok: false, reason: 'credentials in URL are not allowed' };
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (METADATA_HOSTS.has(hostname)) return { ok: false, reason: 'cloud metadata endpoint blocked' };
  if (type !== 'lmstudio' && url.protocol !== 'https:') return { ok: false, reason: 'https required for this provider type' };

  let addresses: string[];
  if (isIP(hostname)) addresses = [hostname];
  else {
    try {
      const resolved = await lookup(hostname, { all: true, verbatim: true });
      addresses = resolved.map((r) => r.address);
    } catch {
      return { ok: false, reason: `DNS resolution failed for ${hostname}` };
    }
  }
  if (addresses.length === 0) return { ok: false, reason: 'no addresses resolved' };
  const allowPrivate = type === 'lmstudio' || allowedHosts.map((h) => h.toLowerCase()).includes(hostname);
  for (const addr of addresses) {
    if (isMetadataAddress(addr)) return { ok: false, reason: `metadata address blocked (${addr})`, hostname, addresses };
    if (isPrivateIp(addr) && !allowPrivate) {
      return { ok: false, reason: `private/loopback address ${addr} not allowed for '${type}' (allow-list the host if intended)`, hostname, addresses };
    }
  }
  return { ok: true, hostname, addresses };
}
