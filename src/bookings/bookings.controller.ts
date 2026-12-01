import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { Role } from '../generated/prisma/enums.js';
import { QuoteBookingDto } from './dto/quote-booking.dto.js';
import { QuoteService } from './quote.service.js';

@ApiTags('Bookings')
@ApiBearerAuth()
@Controller('bookings')
export class BookingsController {
  constructor(private readonly quoteService: QuoteService) {}

  @Post('quote')
  @HttpCode(200)
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'Get a price and availability quote',
    description:
      'Read-only. Calculates days, rental, delivery/install fee, insurance and total, ' +
      'and checks stock for the requested period. If stock is short, it still returns 200 ' +
      'with available=false and the list of shortages. Also reports whether the wallet balance covers the total.',
  })
  @ApiResponse({ status: 200, description: 'Quote with availability and pricing' })
  @ApiResponse({
    status: 400,
    description:
      'Invalid dates, nothing selected, or an item/package is missing or inactive',
  })
  quote(@Body() dto: QuoteBookingDto, @CurrentUser() user: AuthUser) {
    return this.quoteService.quote(dto, user);
  }
}