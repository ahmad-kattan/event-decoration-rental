import {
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

const TRANSITION_SELECT = {
  id: true,
  status: true,
  customerId: true,
  rentalTotal: true,
  serviceTotal: true,
  insuranceAmount: true,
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
}