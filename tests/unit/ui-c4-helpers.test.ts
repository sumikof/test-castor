// C4 helpers: the page 403 names its capability (the error page shows the role it needs), and the
// 「n分前から」 of an unobserved case reads naturally under a minute.
import { describe, expect, it } from 'vitest';
import { CAPABILITY_MIN_ROLE, capabilityOfForbiddenMessage, forbiddenPageMessage } from '../../src/domain/rbac';
import type { Capability } from '../../src/domain/rbac';
import { formatSinceLastSeen } from '../../src/ui/format';

describe('forbiddenPageMessage / capabilityOfForbiddenMessage', () => {
  it('round-trips every capability and ignores other messages', () => {
    for (const capability of Object.keys(CAPABILITY_MIN_ROLE) as Array<Capability>) {
      expect(capabilityOfForbiddenMessage(forbiddenPageMessage(capability))).toBe(capability);
    }
    expect(capabilityOfForbiddenMessage('insufficient role')).toBeUndefined();
    expect(capabilityOfForbiddenMessage('insufficient role: toString')).toBeUndefined();
    expect(capabilityOfForbiddenMessage('nope')).toBeUndefined();
  });
});

describe('formatSinceLastSeen', () => {
  const NOW = 1_000_000_000_000;
  it('says 「直近の同期から」 under a minute, else the relative time + から', () => {
    expect(formatSinceLastSeen(NOW - 10_000, NOW)).toBe('直近の同期から');
    expect(formatSinceLastSeen(NOW - 5 * 60_000, NOW)).toBe('5分前から');
    expect(formatSinceLastSeen(NOW - 3 * 86_400_000, NOW)).toBe('3日前から');
  });
});
