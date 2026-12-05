// Client address coarsening for logs (C3-04): enough to see where failures come from, not enough to
// identify a single host. Pure; no Void or DB imports.

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function ipv4Prefix(ip: string): string | null {
  const m = IPV4_RE.exec(ip);
  if (!m) {
    return null;
  }
  const octets = m.slice(1, 5).map(Number);
  if (octets.some((o) => o > 255)) {
    return null;
  }
  return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`;
}

function hextets(part: string | undefined): Array<string> {
  return part === undefined || part === '' ? [] : part.split(':');
}

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function ipv6Groups(ip: string): Array<number> | null {
  if (!/^[0-9a-fA-F:]+$/.test(ip) || !ip.includes(':')) {
    return null;
  }
  const halves = ip.split('::');
  if (halves.length > 2) {
    return null;
  }
  const head = hextets(halves[0]);
  const tail = hextets(halves[1]);
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) {
    return null;
  }
  const groups = [...head, ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => '0'), ...tail];
  if (groups.some((g) => g.length < 1 || g.length > 4)) {
    return null;
  }
  return groups.map((g) => Number.parseInt(g, 16));
}

/**
 * IPv4 → `/24` (`192.0.2.0/24`), IPv6 → `/48` (`2001:db8:1::/48`), IPv4-mapped IPv6 → its IPv4 `/24`.
 * `'local'` (no cf-connecting-ip) stays `'local'`; anything else becomes `'invalid'`, so an arbitrary
 * header value is never logged.
 */
export function truncateIp(ip: string): string {
  if (ip === 'local') {
    return 'local';
  }
  const v4 = ipv4Prefix(ip);
  if (v4 !== null) {
    return v4;
  }
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped?.[1] !== undefined) {
    return ipv4Prefix(mapped[1]) ?? 'invalid';
  }
  const groups = ipv6Groups(ip);
  if (groups === null) {
    return 'invalid';
  }
  return `${groups
    .slice(0, 3)
    .map((g) => g.toString(16))
    .join(':')}::/48`;
}
