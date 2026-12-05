// C3-04: client addresses are coarsened before they reach a log line.
import { describe, expect, it } from 'vitest';
import { truncateIp } from '../../src/domain/ip';

describe('truncateIp', () => {
  it('IPv4 → /24', () => {
    expect(truncateIp('203.0.113.77')).toBe('203.0.113.0/24');
    expect(truncateIp('10.0.0.1')).toBe('10.0.0.0/24');
  });

  it('IPv6 → /48, also with :: compression and upper case', () => {
    expect(truncateIp('2001:db8:abcd:12::1')).toBe('2001:db8:abcd::/48');
    expect(truncateIp('2001:0DB8:0000:0000:0000:0000:0000:0001')).toBe('2001:db8:0::/48');
    expect(truncateIp('2001:db8::1')).toBe('2001:db8:0::/48');
    expect(truncateIp('::1')).toBe('0:0:0::/48');
  });

  it('IPv4-mapped IPv6 → the IPv4 /24', () => {
    expect(truncateIp('::ffff:198.51.100.9')).toBe('198.51.100.0/24');
  });

  it("'local' stays, anything else is 'invalid' (no arbitrary header text in logs)", () => {
    expect(truncateIp('local')).toBe('local');
    for (const v of ['', 'b', '256.1.1.1', '1.2.3', '1:2:3:4:5:6:7:8:9', '1::2::3', 'a@b.c', '<script>', '12345::1']) {
      expect(truncateIp(v), v).toBe('invalid');
    }
  });
});
