import 'dotenv/config';
import * as bcrypt from 'bcrypt';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { Role } from '../src/generated/prisma/enums.js';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const BCRYPT_ROUNDS = 10;
const DEMO_CUSTOMER_EMAIL = 'customer@example.com';
const DEMO_CUSTOMER_PASSWORD = 'Customer123!';

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    throw new Error('ADMIN_EMAIL or ADMIN_PASSWORD is missing');
  }

  if (password.length < 6) {
    throw new Error('ADMIN_PASSWORD must be at least 6 characters');
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  const admin = await prisma.user.upsert({
    where: { email },
    create: {
      email,
      passwordHash,
      name: 'Platform Admin',
      role: Role.ADMIN,
      wallet: { create: {} },
    },
    update: {
      role: Role.ADMIN,
      isActive: true,
      wallet: { upsert: { create: {}, update: {} } },
    },
    select: {
      id: true,
      email: true,
      role: true,
      isActive: true,
      wallet: {
        select: {
          id: true,
          availableBalance: true,
          heldBalance: true,
        },
      },
    },
  });

  const otherAdmins = await prisma.user.count({
    where: { role: Role.ADMIN, id: { not: admin.id } },
  });

  if (otherAdmins > 0) {
    console.warn(
      `WARNING: found ${otherAdmins} other ADMIN account(s). ` +
        'Prefer a single admin account for the platform.',
    );
  }

  if (admin.isActive === false) {
    console.warn('WARNING: the admin account is inactive.');
  }

  console.log('Admin account ready:', {
    id: admin.id,
    email: admin.email,
    role: admin.role,
    walletId: admin.wallet?.id,
    available: admin.wallet?.availableBalance.toString(),
    held: admin.wallet?.heldBalance.toString(),
  });

  const customerPasswordHash = await bcrypt.hash(
    DEMO_CUSTOMER_PASSWORD,
    BCRYPT_ROUNDS,
  );

  const customer = await prisma.user.upsert({
    where: { email: DEMO_CUSTOMER_EMAIL },
    create: {
      email: DEMO_CUSTOMER_EMAIL,
      passwordHash: customerPasswordHash,
      name: 'Demo Customer',
      role: Role.CUSTOMER,
      wallet: { create: {} },
    },
    update: {
      role: Role.CUSTOMER,
      isActive: true,
      wallet: { upsert: { create: {}, update: {} } },
    },
    select: {
      id: true,
      email: true,
      role: true,
      wallet: {
        select: {
          id: true,
          availableBalance: true,
          heldBalance: true,
        },
      },
    },
  });

  console.log('Demo customer ready:', {
    id: customer.id,
    email: customer.email,
    role: customer.role,
    walletId: customer.wallet?.id,
    available: customer.wallet?.availableBalance.toString(),
    held: customer.wallet?.heldBalance.toString(),
  });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
