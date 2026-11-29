import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { Role, WalletTransactionType } from '../generated/prisma/enums.js';
import { buildPaginationMeta } from '../common/utils/pagination.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ListTransactionsQueryDto } from './dto/list-transactions-query.dto.js';
import { TopupDto } from './dto/topup.dto.js';

export type Tx = Prisma.TransactionClient;

const BALANCE_SELECT = {
  id: true,
  availableBalance: true,
  heldBalance: true,
} satisfies Prisma.WalletSelect;

const TRANSACTION_SELECT = {
  id: true,
  type: true,
  amount: true,
  bookingId: true,
  createdAt: true,
} satisfies Prisma.WalletTransactionSelect;

const CHARGE_TYPES = new Set<WalletTransactionType>([
  WalletTransactionType.RENT_CHARGE,
  WalletTransactionType.CANCEL_FEE,
  WalletTransactionType.LATE_FEE,
  WalletTransactionType.COMPENSATION,
]);

@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyWallet(userId: number) {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
      select: BALANCE_SELECT,
    });

    if (!wallet) {
      throw new NotFoundException('Wallet not found');
    }

    return wallet;
  }

  async topup(userId: number, dto: TopupDto) {
    const amount = new Prisma.Decimal(dto.amount);
    this.assertPositiveAmount(amount);

    return this.prisma.$transaction(async (tx) => {
      const wallet = await tx.wallet.update({
        where: { userId },
        data: { availableBalance: { increment: amount } },
        select: BALANCE_SELECT,
      });

      const transaction = await tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          type: WalletTransactionType.TOPUP,
          amount,
          bookingId: null,
        },
        select: TRANSACTION_SELECT,
      });

      return {
        id: wallet.id,
        availableBalance: wallet.availableBalance,
        heldBalance: wallet.heldBalance,
        transaction,
      };
    });
  }

  async listTransactions(userId: number, query: ListTransactionsQueryDto) {
    const { page, limit, type } = query;

    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!wallet) {
      throw new NotFoundException('Wallet not found');
    }

    const where: Prisma.WalletTransactionWhereInput = {
      walletId: wallet.id,
      ...(type ? { type } : {}),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.walletTransaction.findMany({
        where,
        select: TRANSACTION_SELECT,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.walletTransaction.count({ where }),
    ]);

    return { data, meta: buildPaginationMeta(total, page, limit) };
  }

  async getCompanyWallet(tx: Tx) {
    const wallet = await tx.wallet.findFirst({
      where: { user: { role: Role.ADMIN } },
      select: BALANCE_SELECT,
    });

    if (!wallet) {
      throw new InternalServerErrorException(
        'Company wallet missing. Run the seed',
      );
    }

    return wallet;
  }

  async hold(
    tx: Tx,
    userId: number,
    amount: Prisma.Decimal,
    bookingId: number,
  ) {
    this.assertPositiveAmount(amount);

    const updated = await tx.wallet.updateMany({
      where: { userId, availableBalance: { gte: amount } },
      data: {
        availableBalance: { decrement: amount },
        heldBalance: { increment: amount },
      },
    });

    if (updated.count !== 1) {
      throw new BadRequestException('Insufficient available balance');
    }

    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { userId },
      select: { id: true },
    });

    await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        type: WalletTransactionType.HOLD,
        amount,
        bookingId,
      },
    });
  }

  async release(
    tx: Tx,
    userId: number,
    amount: Prisma.Decimal,
    bookingId: number,
    type: WalletTransactionType = WalletTransactionType.RELEASE,
  ) {
    this.assertPositiveAmount(amount);

    const updated = await tx.wallet.updateMany({
      where: { userId, heldBalance: { gte: amount } },
      data: {
        heldBalance: { decrement: amount },
        availableBalance: { increment: amount },
      },
    });

    if (updated.count !== 1) {
      throw new BadRequestException('Insufficient held balance');
    }

    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { userId },
      select: { id: true },
    });

    await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        type,
        amount,
        bookingId,
      },
    });
  }

  async chargeToCompany(
    tx: Tx,
    userId: number,
    amount: Prisma.Decimal,
    type: WalletTransactionType,
    bookingId: number,
  ) {
    this.assertPositiveAmount(amount);

    if (!CHARGE_TYPES.has(type)) {
      throw new BadRequestException(
        'Invalid charge type. Allowed: RENT_CHARGE, CANCEL_FEE, LATE_FEE, COMPENSATION',
      );
    }

    const customerWallet = await tx.wallet.findUniqueOrThrow({
      where: { userId },
      select: { id: true },
    });
    const companyWallet = await this.getCompanyWallet(tx);

    const ops = [
      { walletId: customerWallet.id, kind: 'customer' as const },
      { walletId: companyWallet.id, kind: 'company' as const },
    ].sort((a, b) => a.walletId - b.walletId);

    for (const op of ops) {
      if (op.kind === 'customer') {
        const updated = await tx.wallet.updateMany({
          where: { id: op.walletId, heldBalance: { gte: amount } },
          data: { heldBalance: { decrement: amount } },
        });
        if (updated.count !== 1) {
          throw new BadRequestException('Insufficient held balance');
        }
      } else {
        const updated = await tx.wallet.updateMany({
          where: { id: op.walletId },
          data: { availableBalance: { increment: amount } },
        });
        if (updated.count !== 1) {
          throw new ConflictException('Company wallet update failed');
        }
      }
    }

    await tx.walletTransaction.create({
      data: {
        walletId: customerWallet.id,
        type,
        amount,
        bookingId,
      },
    });

    await tx.walletTransaction.create({
      data: {
        walletId: companyWallet.id,
        type,
        amount,
        bookingId,
      },
    });
  }

  private assertPositiveAmount(amount: Prisma.Decimal) {
    if (amount.lte(0)) {
      throw new BadRequestException('Amount must be greater than zero');
    }
  }
}
