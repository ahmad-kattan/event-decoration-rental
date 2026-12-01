import { Module } from '@nestjs/common';
import { AvailabilityService } from './availability/availability.service.js';
import { BookingsController } from './bookings.controller.js';
import { PricingService } from './pricing/pricing.service.js';
import { QuoteService } from './quote.service.js';

// If PrismaModule / ConfigModule are not global in your app, import them here.
@Module({
  controllers: [BookingsController],
  providers: [PricingService, AvailabilityService, QuoteService],
  exports: [PricingService, AvailabilityService],
})
export class BookingsModule {}