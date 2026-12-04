const MS_PER_DAY = 86_400_000;

export interface ReservationSpan {
  start: Date;
  /** Inclusive */
  end: Date;
  quantity: number;
}

/** Highest number of units reserved at the same moment. Dates are inclusive. */
export function peakConcurrentQuantity(spans: ReservationSpan[]): number {
  const events: { time: number; delta: number }[] = [];

  for (const s of spans) {
    if (s.quantity <= 0) continue;
    events.push({ time: s.start.getTime(), delta: s.quantity });
    events.push({ time: s.end.getTime() + MS_PER_DAY, delta: -s.quantity });
  }

  // At the same instant, releases are processed before new reservations
  events.sort((a, b) => a.time - b.time || a.delta - b.delta);

  let current = 0;
  let peak = 0;
  for (const e of events) {
    current += e.delta;
    if (current > peak) peak = current;
  }
  return peak;
}
