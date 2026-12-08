import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../generated/prisma/client.js';
import {
  BookingStatus,
  WalletTransactionType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WalletService } from '../wallet/wallet.service.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { assertTransition } from './booking-state.util.js';
import { InspectBookingDto } from './dto/inspect-booking.dto.js';

const TRANSITION_SELECT = {
  id: true,
  status: true,
  customerId: true,
  endDate: true,
  rentalTotal: true,
  serviceTotal: true,
  insuranceAmount: true,
  lateFee: true,
} satisfies Prisma.BookingSelect;

@Injectable()
export class BookingsWorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
    private readonly config: ConfigService,
  ) {}

  async accept(id: number, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.loadOrThrow(tx, { id });
      assertTransition(booking.status, BookingStatus.ACCEPTED);

      await this.guardedUpdate(tx, id, booking.status, {
        status: BookingStatus.ACCEPTED,
        reviewedById: user.userId,
        reviewedAt: new Date(),
      });

      return { id, status: BookingStatus.ACCEPTED };
    });
  }

  async reject(id: number, user: AuthUser, reason?: string) {
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.loadOrThrow(tx, { id });
      assertTransition(booking.status, BookingStatus.REJECTED);

      await this.guardedUpdate(tx, id, booking.status, {
        status: BookingStatus.REJECTED,
        reviewedById: user.userId,
        reviewedAt: new Date(),
        rejectReason: reason?.trim() || null,
      });

      const held = this.heldTotal(booking);
      await this.wallet.release(tx, booking.customerId, held, id);

      return {
        id,
        status: BookingStatus.REJECTED,
        refunded: held.toFixed(2),
      };
    });
  }

  async cancel(id: number, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      // Not found and "not yours" look the same on purpose
      const booking = await this.loadOrThrow(tx, {
        id,
        customerId: user.userId,
      });
      assertTransition(booking.status, BookingStatus.CANCELLED);

      const held = this.heldTotal(booking);
      const fee =
        booking.status === BookingStatus.ACCEPTED
          ? booking.rentalTotal
              .mul(this.getCancelFeePercent())
              .div(100)
              .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
          : new Prisma.Decimal(0);
      const refund = held.minus(fee);

      await this.guardedUpdate(tx, id, booking.status, {
        status: BookingStatus.CANCELLED,
        cancelledAt: new Date(),
        cancellationFee: fee,
      });

      // Charge first (it consumes held balance), then release the rest
      if (fee.gt(0)) {
        await this.wallet.chargeToCompany(
          tx,
          booking.customerId,
          fee,
          WalletTransactionType.CANCEL_FEE,
          id,
        );
      }
      if (refund.gt(0)) {
        await this.wallet.release(tx, booking.customerId, refund, id);
      }

      return {
        id,
        status: BookingStatus.CANCELLED,
        cancellationFee: fee.toFixed(2),
        refunded: refund.toFixed(2),
      };
    });
  }

  async deliver(id: number, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.loadOrThrow(tx, { id });
      assertTransition(booking.status, BookingStatus.IN_PROGRESS);

      await this.guardedUpdate(tx, id, booking.status, {
        status: BookingStatus.IN_PROGRESS,
        deliveredById: user.userId,
        deliveredAt: new Date(),
      });

      // Rent + service go to the company, the insurance stays held
      const charged = booking.rentalTotal.plus(booking.serviceTotal);
      await this.wallet.chargeToCompany(
        tx,
        booking.customerId,
        charged,
        WalletTransactionType.RENT_CHARGE,
        id,
      );

      return {
        id,
        status: BookingStatus.IN_PROGRESS,
        charged: charged.toFixed(2),
        insuranceHeld: booking.insuranceAmount.toFixed(2),
      };
    });
  }

  async markReturned(id: number) {
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.loadOrThrow(tx, { id });
      assertTransition(booking.status, BookingStatus.RETURNED);

      const returnedAt = new Date();
      const lateDays = this.calcLateDays(booking.endDate, returnedAt);
      const lateFee = booking.rentalTotal
        .mul(this.getLateFeePercent())
        .div(100)
        .mul(lateDays)
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

      await this.guardedUpdate(tx, id, booking.status, {
        status: BookingStatus.RETURNED,
        returnedAt,
        lateDays,
        lateFee,
      });

      return {
        id,
        status: BookingStatus.RETURNED,
        returnedAt,
        lateDays,
        lateFee: lateFee.toFixed(2),
      };
    });
  }

  async inspect(id: number, user: AuthUser, dto: InspectBookingDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const booking = await this.loadOrThrow(tx, { id });
        assertTransition(booking.status, BookingStatus.COMPLETED);

        // 1) Validate the inspection against what was actually booked
        const bookedRows = await tx.bookingItem.groupBy({
          by: ['itemId'],
          where: { bookingId: id },
          _sum: { quantity: true },
        });
        const bookedByItem = new Map(
          bookedRows.map((r) => [r.itemId, r._sum.quantity ?? 0]),
        );

        const lines = dto.items;
        const seen = new Set<number>();
        for (const l of lines) {
          if (seen.has(l.itemId)) {
            throw new BadRequestException(
              `Duplicate item in inspection: ${l.itemId}`,
            );
          }
          if (!bookedByItem.has(l.itemId)) {
            throw new BadRequestException(
              `Item ${l.itemId} is not part of this booking`,
            );
          }
          seen.add(l.itemId);
        }
        const notInspected = [...bookedByItem.keys()].filter(
          (k) => !seen.has(k),
        );
        if (notInspected.length > 0) {
          throw new BadRequestException(
            `Inspection is missing items: ${notInspected.join(', ')}`,
          );
        }

        const itemRows = await tx.item.findMany({
          where: { id: { in: [...seen] } },
          select: { id: true, replacementValue: true },
        });
        const replacementById = new Map(
          itemRows.map((i) => [i.id, i.replacementValue]),
        );

        let compensationTotal = new Prisma.Decimal(0);
        for (const l of lines) {
          const damaged = l.damagedQuantity ?? 0;
          const missing = l.missingQuantity ?? 0;
          const booked = bookedByItem.get(l.itemId)!;

          if (l.okQuantity + damaged + missing !== booked) {
            throw new BadRequestException(
              `Item ${l.itemId}: ok + damaged + missing must equal the booked quantity (${booked})`,
            );
          }

          const amount = new Prisma.Decimal(l.compensationAmount ?? 0);
          const maxAmount = replacementById
            .get(l.itemId)!
            .mul(damaged + missing);
          if (amount.gt(maxAmount)) {
            throw new BadRequestException(
              `Item ${l.itemId}: compensation cannot exceed ${maxAmount.toFixed(2)}`,
            );
          }
          compensationTotal = compensationTotal.plus(amount);
        }

        // 2) Settlement math (compensation first, late fee gets the rest)
        const insurance = booking.insuranceAmount;//200
        const owed = booking.lateFee.plus(compensationTotal);//100
        const deducted = owed.lt(insurance) ? owed : insurance;//100
        const compensationCharge = compensationTotal.lt(deducted)//70
          ? compensationTotal
          : deducted;
        const lateFeeCharge = deducted.minus(compensationCharge);//30
        const refund = insurance.minus(deducted);//100

        // 3) Close the booking first (guards against concurrent inspections)
        await this.guardedUpdate(tx, id, booking.status, {
          status: BookingStatus.COMPLETED,
          inspectedById: user.userId,
          inspectedAt: new Date(),
          compensationTotal,
        });

        await tx.inspectionItem.createMany({
          data: lines.map((l) => ({
            bookingId: id,
            itemId: l.itemId,
            okQuantity: l.okQuantity,
            damagedQuantity: l.damagedQuantity ?? 0,
            missingQuantity: l.missingQuantity ?? 0,
            compensationAmount: new Prisma.Decimal(l.compensationAmount ?? 0),
            notes: l.notes ?? null,
          })),
        });

        // 4) Inventory, ordered by item id to avoid deadlocks
        const sorted = [...lines].sort((a, b) => a.itemId - b.itemId);
        for (const l of sorted) {
          const damaged = l.damagedQuantity ?? 0;
          const missing = l.missingQuantity ?? 0;
          if (damaged === 0 && missing === 0) continue;
          await tx.item.update({
            where: { id: l.itemId },
            data: {
              damagedQuantity: { increment: damaged },
              totalQuantity: { decrement: missing },
            },
          });
        }

        // 5) Wallet
        if (compensationCharge.gt(0)) {
          await this.wallet.chargeToCompany(
            tx,
            booking.customerId,
            compensationCharge,
            WalletTransactionType.COMPENSATION,
            id,
          );
        }
        if (lateFeeCharge.gt(0)) {
          await this.wallet.chargeToCompany(
            tx,
            booking.customerId,
            lateFeeCharge,
            WalletTransactionType.LATE_FEE,
            id,
          );
        }
        if (refund.gt(0)) {
          await this.wallet.release(
            tx,
            booking.customerId,
            refund,
            id,
            WalletTransactionType.INSURANCE_REFUND,
          );
        }

        return {
          id,
          status: BookingStatus.COMPLETED,
          settlement: {
            insuranceAmount: insurance.toFixed(2),
            lateFee: booking.lateFee.toFixed(2),
            compensationTotal: compensationTotal.toFixed(2),
            deductedCompensation: compensationCharge.toFixed(2),
            deductedLateFee: lateFeeCharge.toFixed(2),
            refunded: refund.toFixed(2),
            uncollected: owed.minus(deducted).toFixed(2),
          },
        };
      },
      { timeout: 10000 },
    );
  }

  private async loadOrThrow(
    tx: Prisma.TransactionClient,
    where: Prisma.BookingWhereInput & { id: number },
  ) {
    const booking = await tx.booking.findFirst({
      where,
      select: TRANSITION_SELECT,
    });
    if (!booking) throw new NotFoundException('Booking not found');
    return booking;
  }

  /** Update only if the status is still what we read; otherwise someone else got there first. */
  private async guardedUpdate(
    tx: Prisma.TransactionClient,
    id: number,
    expected: BookingStatus,
    data: Prisma.BookingUncheckedUpdateManyInput,
  ) {
    const updated = await tx.booking.updateMany({
      where: { id, status: expected },
      data,
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'Booking status was changed by another request',
      );
    }
  }

  private heldTotal(b: {
    rentalTotal: Prisma.Decimal;
    serviceTotal: Prisma.Decimal;
    insuranceAmount: Prisma.Decimal;
  }) {
    return b.rentalTotal.plus(b.serviceTotal).plus(b.insuranceAmount);
  }

  private getCancelFeePercent(): Prisma.Decimal {
    const raw = this.config.get<string | number>('CANCEL_FEE_PERCENT') ?? 10;
    const percent = new Prisma.Decimal(raw);
    if (percent.isNaN() || percent.lt(0) || percent.gt(100)) {
      throw new InternalServerErrorException('Invalid CANCEL_FEE_PERCENT');
    }
    return percent;
  }

  /** Whole days after endDate (UTC dates). Returning on endDate itself is not late. */
  private calcLateDays(endDate: Date, returnedAt: Date): number {
    const MS_PER_DAY = 86_400_000;
    const returnedDay = Date.UTC(
      returnedAt.getUTCFullYear(),
      returnedAt.getUTCMonth(),
      returnedAt.getUTCDate(),
    );
    const endDay = Date.UTC(
      endDate.getUTCFullYear(),
      endDate.getUTCMonth(),
      endDate.getUTCDate(),
    );
    return Math.max(0, Math.round((returnedDay - endDay) / MS_PER_DAY));
  }

  private getLateFeePercent(): Prisma.Decimal {
    const raw =
      this.config.get<string | number>('LATE_FEE_PERCENT_PER_DAY') ?? 2;
    const percent = new Prisma.Decimal(raw);
    if (percent.isNaN() || percent.lt(0) || percent.gt(100)) {
      throw new InternalServerErrorException(
        'Invalid LATE_FEE_PERCENT_PER_DAY',
      );
    }
    return percent;
  }
}
