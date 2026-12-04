import { BadRequestException } from '@nestjs/common';

export const MAX_BOOKING_DAYS = 30;
const DAY_MS = 86_400_000;

/** Parses a strict YYYY-MM-DD string into a UTC-midnight Date. */
export function parseDateOnly(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new BadRequestException('Dates must be in YYYY-MM-DD format');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new BadRequestException(`Invalid date: ${value}`);
  }
  return date;
}

/** Inclusive number of days: 10th -> 12th = 3 days. UTC-based, DST-safe. */
export function diffDaysInclusive(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1;
}

export function todayUtc(now = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

/** Shared by quote and create-booking so both enforce the same rules. */
export function assertValidRange(start: Date, end: Date, now = new Date()) {
  if (end.getTime() < start.getTime()) {
    throw new BadRequestException('endDate must be on or after startDate');
  }
  if (start.getTime() < todayUtc(now).getTime()) {
    throw new BadRequestException('startDate cannot be in the past');
  }
  if (diffDaysInclusive(start, end) > MAX_BOOKING_DAYS) {
    throw new BadRequestException(
      `A booking cannot exceed ${MAX_BOOKING_DAYS} days`,
    );
  }
}
