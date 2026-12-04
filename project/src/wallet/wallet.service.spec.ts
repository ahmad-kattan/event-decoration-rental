import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '../generated/prisma/client.js';
import { Role, WalletTransactionType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WalletService, type Tx } from './wallet.service.js';

type WalletRow = {
  id: number;
  userId: number;
  availableBalance: Prisma.Decimal;
  heldBalance: Prisma.Decimal;
  role: Role;
};

type TxRow = {
  id: number;
  walletId: number;
  type: WalletTransactionType;
  amount: Prisma.Decimal;
  bookingId: number | null;
};

function createStatefulPrisma() {
  const wallets = new Map<number, WalletRow>();
  const transactions: TxRow[] = [];
  let nextWalletId = 1;
  let nextTxId = 1;

  const sumAll = () =>
    [...wallets.values()].reduce(
      (acc, w) => acc.plus(w.availableBalance).plus(w.heldBalance),
      new Prisma.Decimal(0),
    );

  const walletApi = {
    findUniqueOrThrow: async ({
      where,
      select,
    }: {
      where: { userId?: number; id?: number };
      select?: Record<string, boolean>;
    }) => {
      const row =
        where.userId != null
          ? [...wallets.values()].find((w) => w.userId === where.userId)
          : wallets.get(where.id!);
      if (!row) throw new Error('Wallet not found');
      if (!select) return { ...row };
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(select)) {
        if (select[key]) out[key] = (row as Record<string, unknown>)[key];
      }
      return out;
    },
    findFirst: async ({
      where,
      select,
    }: {
      where: { user?: { role: Role } };
      select?: Record<string, boolean>;
    }) => {
      const row = [...wallets.values()].find(
        (w) => w.role === where.user?.role,
      );
      if (!row) return null;
      if (!select) return { ...row };
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(select)) {
        if (select[key]) out[key] = (row as Record<string, unknown>)[key];
      }
      return out;
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: {
        userId?: number;
        id?: number;
        availableBalance?: { gte: Prisma.Decimal };
        heldBalance?: { gte: Prisma.Decimal };
      };
      data: {
        availableBalance?: {
          increment?: Prisma.Decimal;
          decrement?: Prisma.Decimal;
        };
        heldBalance?: {
          increment?: Prisma.Decimal;
          decrement?: Prisma.Decimal;
        };
      };
    }) => {
      const row =
        where.userId != null
          ? [...wallets.values()].find((w) => w.userId === where.userId)
          : wallets.get(where.id!);

      if (!row) return { count: 0 };

      if (
        where.availableBalance?.gte != null &&
        row.availableBalance.lt(where.availableBalance.gte)
      ) {
        return { count: 0 };
      }
      if (
        where.heldBalance?.gte != null &&
        row.heldBalance.lt(where.heldBalance.gte)
      ) {
        return { count: 0 };
      }

      if (data.availableBalance?.decrement) {
        row.availableBalance = row.availableBalance.minus(
          data.availableBalance.decrement,
        );
      }
      if (data.availableBalance?.increment) {
        row.availableBalance = row.availableBalance.plus(
          data.availableBalance.increment,
        );
      }
      if (data.heldBalance?.decrement) {
        row.heldBalance = row.heldBalance.minus(data.heldBalance.decrement);
      }
      if (data.heldBalance?.increment) {
        row.heldBalance = row.heldBalance.plus(data.heldBalance.increment);
      }

      return { count: 1 };
    },
  };

  const txApi = {
    wallet: walletApi,
    walletTransaction: {
      create: async ({
        data,
      }: {
        data: {
          walletId: number;
          type: WalletTransactionType;
          amount: Prisma.Decimal;
          bookingId: number | null;
        };
      }) => {
        const row: TxRow = {
          id: nextTxId++,
          walletId: data.walletId,
          type: data.type,
          amount: new Prisma.Decimal(data.amount),
          bookingId: data.bookingId,
        };
        transactions.push(row);
        return row;
      },
    },
  } as unknown as Tx;

  return {
    wallets,
    transactions,
    sumAll,
    tx: txApi,
    seedWallet(userId: number, role: Role, available: string, held = '0') {
      const id = nextWalletId++;
      wallets.set(id, {
        id,
        userId,
        role,
        availableBalance: new Prisma.Decimal(available),
        heldBalance: new Prisma.Decimal(held),
      });
      return id;
    },
  };
}

describe('WalletService (internal)', () => {
  let service: WalletService;
  let store: ReturnType<typeof createStatefulPrisma>;

  beforeEach(async () => {
    store = createStatefulPrisma();

    const module: TestingModule = await Test.createTestingModule({
      providers: [WalletService, { provide: PrismaService, useValue: {} }],
    }).compile();

    service = module.get(WalletService);
  });

  it('hold fails when amount exceeds available', async () => {
    store.seedWallet(1, Role.CUSTOMER, '50.00');
    store.seedWallet(2, Role.ADMIN, '0');

    await expect(
      service.hold(store.tx, 1, new Prisma.Decimal('50.01'), 10),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('concurrent holds: only one succeeds when balance covers one', async () => {
    store.seedWallet(1, Role.CUSTOMER, '100.00');
    store.seedWallet(2, Role.ADMIN, '0');

    const amount = new Prisma.Decimal('100.00');
    const results = await Promise.allSettled([
      service.hold(store.tx, 1, amount, 1),
      service.hold(store.tx, 1, amount, 2),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].status).toBe('rejected');
    if (rejected[0].status === 'rejected') {
      expect(rejected[0].reason).toBeInstanceOf(BadRequestException);
    }

    const customer = [...store.wallets.values()].find((w) => w.userId === 1)!;
    expect(customer.availableBalance.toString()).toBe('0');
    expect(customer.heldBalance.toString()).toBe('100');
  });

  it('chargeToCompany moves held from customer to company available and writes two rows', async () => {
    store.seedWallet(1, Role.CUSTOMER, '0', '80.00');
    store.seedWallet(2, Role.ADMIN, '10.00');

    const before = store.sumAll();
    const amount = new Prisma.Decimal('25.50');

    await service.chargeToCompany(
      store.tx,
      1,
      amount,
      WalletTransactionType.RENT_CHARGE,
      99,
    );

    const customer = [...store.wallets.values()].find((w) => w.userId === 1)!;
    const company = [...store.wallets.values()].find(
      (w) => w.role === Role.ADMIN,
    )!;

    expect(customer.heldBalance.toString()).toBe('54.5');
    expect(company.availableBalance.toString()).toBe('35.5');
    expect(store.sumAll().equals(before)).toBe(true);

    const chargeRows = store.transactions.filter(
      (t) => t.type === WalletTransactionType.RENT_CHARGE,
    );
    expect(chargeRows).toHaveLength(2);
    expect(chargeRows.every((t) => t.amount.equals(amount))).toBe(true);
    expect(chargeRows.every((t) => t.bookingId === 99)).toBe(true);
    expect(new Set(chargeRows.map((t) => t.walletId)).size).toBe(2);
  });

  it('total available+held is conserved across hold/release/charge; grows only on topup-like increment', async () => {
    store.seedWallet(1, Role.CUSTOMER, '200.00');
    store.seedWallet(2, Role.ADMIN, '50.00');

    const baseline = store.sumAll();

    await service.hold(store.tx, 1, new Prisma.Decimal('40'), 1);
    expect(store.sumAll().equals(baseline)).toBe(true);

    await service.release(store.tx, 1, new Prisma.Decimal('10'), 1);
    expect(store.sumAll().equals(baseline)).toBe(true);

    await service.chargeToCompany(
      store.tx,
      1,
      new Prisma.Decimal('15'),
      WalletTransactionType.CANCEL_FEE,
      1,
    );
    expect(store.sumAll().equals(baseline)).toBe(true);

    // simulate topup (available increment only) — total must increase
    const customer = [...store.wallets.values()].find((w) => w.userId === 1)!;
    customer.availableBalance = customer.availableBalance.plus(30);
    expect(store.sumAll().equals(baseline.plus(30))).toBe(true);
  });
});
