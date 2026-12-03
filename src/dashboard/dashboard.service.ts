import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../generated/prisma/client.js';
import {
  BookingStatus,
  Role,
  VerificationStatus,
  WalletTransactionType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WalletService } from '../wallet/wallet.service.js';
import {
  ACTIVE_BOOKING_STATUSES,
  AvailabilityService,
} from '../bookings/availability/availability.service.js';
import { parseDateOnly } from '../bookings/booking-dates.util.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { DashboardRangeQueryDto } from './dto/dashboard-range-query.dto.js';

const MS_PER_DAY = 86_400_000;
const ZERO = new Prisma.Decimal(0);

/** Money that actually lands in the company wallet. */
const REVENUE_TYPES: WalletTransactionType[] = [
  WalletTransactionType.RENT_CHARGE,
  WalletTransactionType.CANCEL_FEE,
  WalletTransactionType.LATE_FEE,
  WalletTransactionType.COMPENSATION,
];

/** Bookings that really took stock out (not rejected or cancelled). */
const RENTED_STATUSES: BookingStatus[] = [
  BookingStatus.ACCEPTED,
  BookingStatus.IN_PROGRESS,
  BookingStatus.RETURNED,
  BookingStatus.COMPLETED,
];

const dateOnly = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * MS_PER_DAY);

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
    private readonly availability: AvailabilityService,
    private readonly config: ConfigService,
  ) {}

  // ===================== Employee =====================

  async employee() {
    const today = this.todayUtc();

    const [
      pendingBookings,
      deliveriesToday,
      returnsToday,
      lateReturns,
      pendingVerifications,
      lowStock,
    ] = await Promise.all([
      this.prisma.booking.count({ where: { status: BookingStatus.PENDING } }),
      this.prisma.booking.count({
        where: { status: BookingStatus.ACCEPTED, startDate: today },
      }),
      this.prisma.booking.count({
        where: { status: BookingStatus.IN_PROGRESS, endDate: today },
      }),
      this.prisma.booking.count({
        where: { status: BookingStatus.IN_PROGRESS, endDate: { lt: today } },
      }),
      this.prisma.identityVerification.count({
        where: { status: VerificationStatus.PENDING },
      }),
      this.lowStock(today),
    ]);

    return {
      date: dateOnly(today),
      pendingBookings,
      deliveriesToday,
      returnsToday,
      lateReturns,
      pendingVerifications,
      lowStock,
    };
  }

  // ===================== Admin =====================

  async admin(query: DashboardRangeQueryDto) {
    const { from, to } = this.resolveRange(query);
    const dateFilter = { gte: from, lt: addDays(to, 1) };
    const company = await this.wallet.getCompanyWallet(this.prisma);

    const [revenueRows, statusRows, topRows, newCustomers] = await Promise.all(
      [
        this.prisma.walletTransaction.groupBy({
          by: ['type'],
          where: {
            walletId: company.id,
            type: { in: REVENUE_TYPES },
            createdAt: dateFilter,
          },
          _sum: { amount: true },
        }),
        this.prisma.booking.groupBy({
          by: ['status'],
          where: { createdAt: dateFilter },
          _count: { _all: true },
        }),
        this.prisma.bookingItem.groupBy({
          by: ['itemId'],
          where: {
            booking: { status: { in: RENTED_STATUSES }, createdAt: dateFilter },
          },
          _sum: { quantity: true },
          orderBy: { _sum: { quantity: 'desc' } },
          take: 5,
        }),
        this.prisma.user.count({
          where: { role: Role.CUSTOMER, createdAt: dateFilter },
        }),
      ],
    );

    // Revenue
    const revenueByType = new Map(
      revenueRows.map((r) => [r.type, r._sum.amount ?? ZERO]),
    );
    const revenueTotal = REVENUE_TYPES.reduce(
      (sum, t) => sum.plus(revenueByType.get(t) ?? ZERO),
      ZERO,
    );

    // Bookings by status (all statuses, zeros included)
    const countByStatus = new Map(statusRows.map((r) => [r.status, r._count._all]));

    // Top items
    const topItems = await this.prisma.item.findMany({
      where: { id: { in: topRows.map((r) => r.itemId) } },
      select: { id: true, name: true },
    });
    const nameById = new Map(topItems.map((i) => [i.id, i.name]));

    return {
      range: { from: dateOnly(from), to: dateOnly(to) },
      revenue: {
        total: revenueTotal.toFixed(2),
        byType: Object.fromEntries(
          REVENUE_TYPES.map((t) => [
            t,
            (revenueByType.get(t) ?? ZERO).toFixed(2),
          ]),
        ),
      },
      bookingsByStatus: Object.fromEntries(
        Object.values(BookingStatus).map((s) => [s, countByStatus.get(s) ?? 0]),
      ),
      topItems: topRows.map((r) => ({
        itemId: r.itemId,
        name: nameById.get(r.itemId) ?? `#${r.itemId}`,
        quantity: r._sum.quantity ?? 0,
      })),
      newCustomers,
    };
  }

  // ===================== Customer =====================

  async customer(user: AuthUser) {
    const [wallet, activeCount, active] = await Promise.all([
      this.prisma.wallet.findUnique({
        where: { userId: user.userId },
        select: { availableBalance: true, heldBalance: true },
      }),
      this.prisma.booking.count({
        where: {
          customerId: user.userId,
          status: { in: ACTIVE_BOOKING_STATUSES },
        },
      }),
      this.prisma.booking.findMany({
        where: {
          customerId: user.userId,
          status: { in: ACTIVE_BOOKING_STATUSES },
        },
        orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
        take: 20,
        select: {
          id: true,
          status: true,
          startDate: true,
          endDate: true,
          fulfillment: true,
          rentalTotal: true,
          serviceTotal: true,
          insuranceAmount: true,
          eventType: { select: { id: true, name: true } },
        },
      }),
    ]);

    return {
      wallet: {
        availableBalance: (wallet?.availableBalance ?? ZERO).toFixed(2),
        heldBalance: (wallet?.heldBalance ?? ZERO).toFixed(2),
      },
      activeBookings: {
        count: activeCount,
        items: active.map((b) => ({
          id: b.id,
          status: b.status,
          startDate: dateOnly(b.startDate),
          endDate: dateOnly(b.endDate),
          fulfillment: b.fulfillment,
          eventType: b.eventType,
          total: b.rentalTotal
            .plus(b.serviceTotal)
            .plus(b.insuranceAmount)
            .toFixed(2),
        })),
      },
    };
  }

  // ===================== Helpers =====================

  private todayUtc(): Date {
    const now = new Date();
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
  }

  private resolveRange(query: DashboardRangeQueryDto) {
    const to = query.to ? parseDateOnly(query.to) : this.todayUtc();
    const from = query.from ? parseDateOnly(query.from) : addDays(to, -29);
    if (from.getTime() > to.getTime()) {
      throw new BadRequestException('"from" must be before or equal to "to"');
    }
    return { from, to };
  }

  private async lowStock(today: Date) {
    const threshold = this.getLowStockThreshold();

    const items = await this.prisma.item.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
    });
    const availability = await this.availability.getAvailability(
      items.map((i) => i.id),
      today,
      today,
    );

    const low = items
      .map((i) => ({
        itemId: i.id,
        name: i.name,
        available: availability.get(i.id)?.available ?? 0,
        usable: availability.get(i.id)?.usable ?? 0,
      }))
      .filter((i) => i.available <= threshold)
      .sort((a, b) => a.available - b.available || a.name.localeCompare(b.name))
      .slice(0, 10);

    return { threshold, items: low };
  }

  private getLowStockThreshold(): number {
    const raw = Number(this.config.get<string | number>('LOW_STOCK_THRESHOLD') ?? 2);
    if (!Number.isInteger(raw) || raw < 0) {
      throw new InternalServerErrorException('Invalid LOW_STOCK_THRESHOLD');
    }
    return raw;
  }
}