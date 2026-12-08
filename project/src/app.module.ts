import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { createObserveModule } from '@nestjs/observe';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import Joi from 'joi';
import { AuthModule } from './auth/auth.module.js';
import { EventTypesModule } from './event-types/event-types.module.js';
import { ItemsModule } from './items/items.module.js';
import { PackagesModule } from './packages/packages.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { UploadModule } from './upload/upload.module.js';
import { UsersModule } from './users/users.module.js';
import { WalletModule } from './wallet/wallet.module.js';
import { VerificationModule } from './verification/verification.module.js';
import { BookingsModule } from './bookings/bookings.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      validationSchema: Joi.object({
        DATABASE_URL: Joi.string().required(),
        JWT_SECRET: Joi.string().required(),
        JWT_EXPIRES_IN: Joi.string().required(),
        ADMIN_EMAIL: Joi.string().email().required(),
        ADMIN_PASSWORD: Joi.string().min(6).required(),
        UPLOADS_DIR: Joi.string().default('./uploads'),
        BASE_URL: Joi.string().uri().required(),
        MAX_IMAGE_SIZE_MB: Joi.number().positive().default(5),
                INSURANCE_PERCENT: Joi.number().min(0).max(100).default(20),
        CANCEL_FEE_PERCENT: Joi.number().min(0).max(100).default(10),
        LATE_FEE_PERCENT_PER_DAY: Joi.number().min(0).max(100).default(2),
        LOW_STOCK_THRESHOLD: Joi.number().integer().min(0).default(2),
      }),
    }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    PrismaModule,
    AuthModule,
    UsersModule,
    WalletModule,
    UploadModule,
    EventTypesModule,
    ItemsModule,
    PackagesModule,
    //VerificationModule,
    BookingsModule,
    DashboardModule,
  ],
  controllers: [],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
