import { Module, Version } from '@nestjs/common';
import { AvailabilityService } from './availability/availability.service.js';
import { BookingsController } from './bookings.controller.js';
import { PricingService } from './pricing/pricing.service.js';
import { QuoteService } from './quote.service.js';
import { BookingsService } from './bookings.service.js';
import { VerificationModule } from '../verification/verification.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { BookingsWorkflowService } from './bookings-workflow.service.js';

// If PrismaModule / ConfigModule are not global in your app, import them here.
@Module({
  controllers: [BookingsController],
  providers: [
    PricingService,
    AvailabilityService,
    QuoteService,
    BookingsService,
    BookingsWorkflowService,
  ],
  exports: [PricingService, AvailabilityService, BookingsService],
  imports: [VerificationModule, WalletModule],
})
export class BookingsModule {}
