import { peakConcurrentQuantity } from './reserved-peak.util.js';

const date = (s: string) => new Date(`${s}T00:00:00.000Z`);
const span = (start: string, end: string, quantity: number) => ({
  start: date(start),
  end: date(end),
  quantity,
});

describe('peakConcurrentQuantity', () => {
  it('returns 0 when there are no reservations', () => {
    expect(peakConcurrentQuantity([])).toBe(0);
  });

  it('returns the quantity of a single reservation', () => {
    expect(peakConcurrentQuantity([span('2026-12-10', '2026-12-12', 6)])).toBe(
      6,
    );
  });

  it('does not add back-to-back reservations (end 12th, start 13th)', () => {
    expect(
      peakConcurrentQuantity([
        span('2026-12-10', '2026-12-12', 6),
        span('2026-12-13', '2026-12-15', 6),
      ]),
    ).toBe(6);
  });

  it('adds reservations that share a day (end 12th, start 12th)', () => {
    expect(
      peakConcurrentQuantity([
        span('2026-12-10', '2026-12-12', 6),
        span('2026-12-12', '2026-12-14', 6),
      ]),
    ).toBe(12);
  });

  it('finds the real peak with nested and separate reservations', () => {
    expect(
      peakConcurrentQuantity([
        span('2026-12-10', '2026-12-20', 3),
        span('2026-12-11', '2026-12-12', 2),
        span('2026-12-15', '2026-12-16', 4),
      ]),
    ).toBe(7);
  });

  it('ignores zero quantities', () => {
    expect(peakConcurrentQuantity([span('2026-12-10', '2026-12-12', 0)])).toBe(
      0,
    );
  });
});
