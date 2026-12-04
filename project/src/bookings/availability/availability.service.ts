import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { BookingStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js'; // adjust path

/** Statuses that hold stock. */
export const ACTIVE_BOOKING_STATUSES: BookingStatus[] = [
  BookingStatus.PENDING,
  BookingStatus.ACCEPTED,
  BookingStatus.IN_PROGRESS,
  BookingStatus.RETURNED,
];

export interface ItemAvailability {
  totalQuantity: number;
  /** total - maintenance - damaged */
  usable: number;
  /** Quantity held by active bookings overlapping the period */
  reserved: number;
  /** usable - reserved (never below 0) */
  available: number;
}

@Injectable()
export class AvailabilityService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Pass `tx` when calling from inside a transaction (create booking),
   * so the check sees the same locked snapshot.
   *
   * Overlap rule (dates are inclusive):
   *   existing.startDate <= end AND existing.endDate >= start
   * Note: this sums ALL overlapping bookings (conservative). Two bookings that
   * don't overlap each other but both overlap the requested period are both counted.
   */
  async getAvailability(
    itemIds: number[],
    start: Date,
    end: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<Map<number, ItemAvailability>> {
    const db: Prisma.TransactionClient = tx ?? this.prisma;
    const result = new Map<number, ItemAvailability>();
    if (itemIds.length === 0) return result;

    const [items, reservedRows] = await Promise.all([
      db.item.findMany({
        where: { id: { in: itemIds } },
        select: {
          id: true,
          totalQuantity: true,
          maintenanceQuantity: true,
          damagedQuantity: true,
        },
      }),
      db.bookingItem.groupBy({
        by: ['itemId'],
        where: {
          itemId: { in: itemIds },
          booking: {
            status: { in: ACTIVE_BOOKING_STATUSES },
            startDate: { lte: end },
            endDate: { gte: start },
          },
        },
        _sum: { quantity: true },
      }),
    ]);

    const reservedById = new Map(
      reservedRows.map((r) => [r.itemId, r._sum.quantity ?? 0]),
    );

    for (const item of items) {
      const usable =
        item.totalQuantity - item.maintenanceQuantity - item.damagedQuantity;
      const reserved = reservedById.get(item.id) ?? 0;
      result.set(item.id, {
        totalQuantity: item.totalQuantity,
        usable,
        reserved,
        available: Math.max(usable - reserved, 0),
      });
    }
    return result;
  }
}
