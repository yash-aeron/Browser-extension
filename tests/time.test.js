import { describe, it, expect } from 'vitest';
import {
  localDateKey,
  startOfLocalDay,
  endOfLocalDay,
  dayBoundsForKey,
  wallTimeToEpoch,
  dateKeyPlus,
  dateKeyDiff,
  parseHM,
  nextWallTimeMs,
  relativeDueLabel,
} from '../src/core/time.js';

// US DST 2026: spring forward Sun Mar 8 (02:00 EST → 07:00Z), fall back Sun Nov 1 (02:00 EDT → 06:00Z).
const NY = 'America/New_York';
const TOKYO = 'Asia/Tokyo';
const UTC = 'UTC';

describe('localDateKey', () => {
  it('splits days at local midnight, not UTC midnight', () => {
    expect(localDateKey(Date.UTC(2026, 9, 24, 20, 0), UTC)).toBe('2026-10-24');
    expect(localDateKey(Date.UTC(2026, 9, 24, 20, 0), TOKYO)).toBe('2026-10-25'); // 05:00 next day JST
  });

  it('is stable across a spring-forward transition', () => {
    expect(localDateKey(Date.UTC(2026, 2, 8, 6, 59, 59), NY)).toBe('2026-03-08'); // 01:59 EST
    expect(localDateKey(Date.UTC(2026, 2, 8, 7, 0, 1), NY)).toBe('2026-03-08'); // 03:00 EDT
  });
});

describe('startOfLocalDay / endOfLocalDay', () => {
  it('midnight on a normal day', () => {
    expect(startOfLocalDay(Date.UTC(2026, 9, 24, 12), UTC)).toBe(Date.UTC(2026, 9, 24));
    expect(endOfLocalDay(Date.UTC(2026, 9, 24, 12), UTC)).toBe(Date.UTC(2026, 9, 25) - 1);
  });

  it('midnight is EST before the spring-forward jump (NY, Mar 8 2026)', () => {
    expect(startOfLocalDay(Date.UTC(2026, 2, 8, 12), NY)).toBe(Date.UTC(2026, 2, 8, 5)); // 00:00 EST = 05:00Z
  });

  it('midnight is EDT before the fall-back jump (NY, Nov 1 2026)', () => {
    expect(startOfLocalDay(Date.UTC(2026, 10, 1, 12), NY)).toBe(Date.UTC(2026, 10, 1, 4)); // 00:00 EDT = 04:00Z
  });

  it('day length is still ~24h across transitions', () => {
    const sod = startOfLocalDay(Date.UTC(2026, 2, 8, 12), NY);
    const eod = endOfLocalDay(Date.UTC(2026, 2, 8, 12), NY);
    expect(eod - sod).toBe(23 * 3600_000 - 1); // 23h civil day, minus the endOf 1ms
  });

  it('endOfLocalDay is DST-safe on a 25h fall-back day (NY, Nov 1 2026 00:30 EDT)', () => {
    const early = Date.UTC(2026, 10, 1, 4, 30); // 00:30 EDT on Nov 1
    expect(endOfLocalDay(early, NY)).toBe(Date.UTC(2026, 10, 2, 5) - 1); // 23:59:59.999 EST
    const bounds = dayBoundsForKey('2026-11-01', NY);
    expect(bounds.eod - bounds.sod).toBe(25 * 3600_000 - 1);
  });
});

describe('wallTimeToEpoch', () => {
  it('normal offset zone', () => {
    expect(wallTimeToEpoch(2026, 10, 24, 9, 0, TOKYO)).toBe(Date.UTC(2026, 9, 24, 0, 0));
  });

  it('ambiguous wall time (fall-back) resolves to the FIRST occurrence', () => {
    expect(wallTimeToEpoch(2026, 11, 1, 1, 30, NY)).toBe(Date.UTC(2026, 10, 1, 5, 30)); // 01:30 EDT
  });
});

describe('nextWallTimeMs', () => {
  it('later today if the time has not passed', () => {
    expect(nextWallTimeMs(Date.UTC(2026, 9, 24, 2, 0), '08:00', NY)).toBe(Date.UTC(2026, 9, 24, 12, 0)); // 08:00 EDT
  });

  it('tomorrow if it already passed', () => {
    expect(nextWallTimeMs(Date.UTC(2026, 9, 24, 20, 0), '08:00', NY)).toBe(Date.UTC(2026, 9, 25, 12, 0));
  });

  it('strictly after now when exactly at the time', () => {
    const at = Date.UTC(2026, 9, 24, 12, 0);
    expect(nextWallTimeMs(at, '08:00', NY)).toBe(Date.UTC(2026, 9, 25, 12, 0));
  });

  it('crosses a fall-back transition correctly', () => {
    // Sat Oct 31 23:00 EDT (= Nov 1 03:00Z) → next 08:00 is Sun Nov 1 08:00 EST = 13:00Z
    expect(nextWallTimeMs(Date.UTC(2026, 10, 1, 3, 0), '08:00', NY)).toBe(Date.UTC(2026, 10, 1, 13, 0));
  });

  it('returns null for invalid time strings', () => {
    expect(nextWallTimeMs(Date.now(), '25:99', NY)).toBeNull();
    expect(nextWallTimeMs(Date.now(), 'nope', NY)).toBeNull();
  });
});

describe('date key arithmetic', () => {
  it('dateKeyPlus rolls months and years', () => {
    expect(dateKeyPlus('2026-01-31', 1)).toBe('2026-02-01');
    expect(dateKeyPlus('2026-03-01', -1)).toBe('2026-02-28'); // 2026 is not a leap year
    expect(dateKeyPlus('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('dateKeyDiff counts whole days in either direction', () => {
    expect(dateKeyDiff('2026-10-24', '2026-10-31')).toBe(7);
    expect(dateKeyDiff('2026-10-31', '2026-10-24')).toBe(-7);
    expect(dateKeyDiff('2026-10-24', '2026-10-24')).toBe(0);
  });
});

describe('parseHM', () => {
  it('accepts h:mm and hh:mm', () => {
    expect(parseHM('08:00')).toBe(480);
    expect(parseHM('8:00')).toBe(480);
    expect(parseHM('23:59')).toBe(1439);
  });
  it('rejects garbage', () => {
    expect(parseHM('25:00')).toBeNull();
    expect(parseHM('8:5')).toBeNull();
    expect(parseHM('')).toBeNull();
    expect(parseHM('abc')).toBeNull();
  });
});

describe('relativeDueLabel', () => {
  const now = Date.UTC(2026, 9, 24, 12);
  it('labels today / tomorrow / future / overdue', () => {
    expect(relativeDueLabel(Date.UTC(2026, 9, 24, 18), now, UTC)).toBe('today');
    expect(relativeDueLabel(Date.UTC(2026, 9, 25, 1), now, UTC)).toBe('tomorrow');
    expect(relativeDueLabel(Date.UTC(2026, 9, 27, 1), now, UTC)).toBe('in 3d');
    expect(relativeDueLabel(Date.UTC(2026, 9, 22, 1), now, UTC)).toBe('2d overdue');
  });
});
