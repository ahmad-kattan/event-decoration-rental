import {
  Body,
  Controller,
  HttpCode,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import {
  ApiErrorResponse,
  ApiPaginatedResponse,
  ApiSuccessResponse,
  arraySchema,
  integerSchema,
  objectSchema,
  stringSchema,
} from '../common/swagger/api-response.schemas.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { BookingStatus, Fulfillment, Role } from '../generated/prisma/enums.js';
import { QuoteBookingDto } from './dto/quote-booking.dto.js';
import { QuoteService } from './quote.service.js';
import { CreateBookingDto } from './dto/create-booking.dto.js';
import { BookingsService } from './bookings.service.js';
import { ListBookingsQueryDto } from './dto/list-bookings-query.dto.js';
import { RejectBookingDto } from './dto/reject-booking.dto.js';
import { BookingsWorkflowService } from './bookings-workflow.service.js';
import { InspectBookingDto } from './dto/inspect-booking.dto.js';

const priceSchema = stringSchema;
const quoteSchema = objectSchema({
  startDate: { type: 'string', format: 'date' },
  endDate: { type: 'string', format: 'date' },
  days: integerSchema,
  fulfillment: { type: 'string', enum: Object.values(Fulfillment) },
  available: { type: 'boolean' },
  shortages: arraySchema(
    objectSchema({
      itemId: integerSchema,
      name: stringSchema,
      required: integerSchema,
      available: integerSchema,
    }),
  ),
  lines: objectSchema({
    items: arraySchema(
      objectSchema({
        name: stringSchema,
        itemId: integerSchema,
        quantity: integerSchema,
        dailyPrice: priceSchema,
        subtotal: priceSchema,
      }),
    ),
    packages: arraySchema(
      objectSchema({
        packageId: integerSchema,
        name: stringSchema,
        dailyPrice: priceSchema,
        subtotal: priceSchema,
        items: arraySchema(
          objectSchema({
            itemId: integerSchema,
            name: stringSchema,
            quantity: integerSchema,
          }),
        ),
      }),
    ),
  }),
  pricing: objectSchema({
    rentalTotal: priceSchema,
    serviceTotal: priceSchema,
    insurancePercent: priceSchema,
    insuranceAmount: priceSchema,
    total: priceSchema,
  }),
  wallet: objectSchema({
    availableBalance: priceSchema,
    enough: { type: 'boolean' },
  }),
});

const bookingListItemSchema = objectSchema({
  id: integerSchema,
  status: { type: 'string', enum: Object.values(BookingStatus) },
  startDate: { type: 'string', format: 'date' },
  endDate: { type: 'string', format: 'date' },
  fulfillment: { type: 'string', enum: Object.values(Fulfillment) },
  customer: objectSchema({ id: integerSchema, name: stringSchema }),
  eventType: objectSchema({ id: integerSchema, name: stringSchema }),
  rejectReason: { type: 'string', nullable: true },
  total: priceSchema,
  createdAt: { type: 'string', format: 'date-time' },
});

const bookingDetailSchema = objectSchema({
  id: integerSchema,
  status: { type: 'string', enum: Object.values(BookingStatus) },
  startDate: { type: 'string', format: 'date' },
  endDate: { type: 'string', format: 'date' },
  address: stringSchema,
  fulfillment: { type: 'string', enum: Object.values(Fulfillment) },
  customer: objectSchema({ id: integerSchema, name: stringSchema }),
  eventType: objectSchema({ id: integerSchema, name: stringSchema }),
  rejectReason: { type: 'string', nullable: true },
  pricing: objectSchema({
    rentalTotal: priceSchema,
    serviceTotal: priceSchema,
    insurancePercent: priceSchema,
    insuranceAmount: priceSchema,
    heldTotal: priceSchema,
    cancellationFee: priceSchema,
    lateDays: integerSchema,
    lateFee: priceSchema,
  }),
  items: arraySchema(
    objectSchema({
      itemId: integerSchema,
      name: stringSchema,
      quantity: integerSchema,
      dailyPrice: priceSchema,
    }),
  ),
  packages: arraySchema(
    objectSchema({
      packageId: integerSchema,
      name: stringSchema,
      dailyPrice: priceSchema,
      items: arraySchema(
        objectSchema({
          itemId: integerSchema,
          name: stringSchema,
          quantity: integerSchema,
        }),
      ),
    }),
  ),
  inspections: arraySchema(
    objectSchema({
      itemId: integerSchema,
      name: stringSchema,
      okQuantity: integerSchema,
      damagedQuantity: integerSchema,
      missingQuantity: integerSchema,
      compensationAmount: priceSchema,
      notes: { type: 'string', nullable: true },
    }),
  ),
  reviewedAt: { type: 'string', format: 'date-time', nullable: true },
  deliveredAt: { type: 'string', format: 'date-time', nullable: true },
  returnedAt: { type: 'string', format: 'date-time', nullable: true },
  cancelledAt: { type: 'string', format: 'date-time', nullable: true },
  createdAt: { type: 'string', format: 'date-time' },
});

const transitionResultSchema = objectSchema({
  id: integerSchema,
  status: { type: 'string', enum: Object.values(BookingStatus) },
});

@ApiTags('Bookings')
@ApiBearerAuth()
@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly quoteService: QuoteService,
    private readonly bookingsService: BookingsService,
    private readonly workflowService: BookingsWorkflowService,
  ) {}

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
  @ApiSuccessResponse(quoteSchema, 200, 'Quote with availability and pricing')
  @ApiErrorResponse(
    400,
    'Invalid dates, nothing selected, or an item/package is missing or inactive',
  )
  quote(@Body() dto: QuoteBookingDto, @CurrentUser() user: AuthUser) {
    return this.quoteService.quote(dto, user);
  }

  @Post()
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'Create a booking request',
    description:
      'Locks stock, re-checks availability, creates a PENDING booking and holds rental + service + insurance from the wallet. Requires an approved identity verification.',
  })
  @ApiSuccessResponse(
    bookingDetailSchema,
    201,
    'Booking created and amount held',
  )
  @ApiErrorResponse(400, 'Invalid input or insufficient balance')
  @ApiErrorResponse(403, 'Identity not verified')
  @ApiErrorResponse(409, 'Not enough stock (returns shortages)')
  create(@Body() dto: CreateBookingDto, @CurrentUser() user: AuthUser) {
    return this.bookingsService.create(dto, user);
  }

  @Get('me')
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'List my bookings',
    description: 'Paginated, optional status and startDate range filters.',
  })
  @ApiPaginatedResponse(bookingListItemSchema, 'Paginated list of my bookings')
  listMine(
    @Query() query: ListBookingsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookingsService.listMine(user, query);
  }

  @Get()
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'List all bookings',
    description: 'Paginated, optional status and startDate range filters.',
  })
  @ApiPaginatedResponse(bookingListItemSchema, 'Paginated list of bookings')
  listAll(@Query() query: ListBookingsQueryDto) {
    return this.bookingsService.listAll(query);
  }

  @Get(':id')
  @Auth()
  @ApiOperation({
    summary: 'Get booking details',
    description:
      'Customers can only see their own bookings. Staff can see any booking.',
  })
  @ApiSuccessResponse(bookingDetailSchema, 200, 'Booking details')
  @ApiErrorResponse(404, 'Booking not found')
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookingsService.findOne(id, user);
  }

  @Patch(':id/accept')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Accept a pending booking',
    description: 'PENDING to ACCEPTED. The insurance and rent stay held.',
  })
  @ApiSuccessResponse(transitionResultSchema, 200, 'Booking accepted')
  @ApiErrorResponse(404, 'Booking not found')
  @ApiErrorResponse(409, 'Invalid status transition')
  accept(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.workflowService.accept(id, user);
  }

  @Patch(':id/reject')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Reject a pending booking',
    description:
      'PENDING to REJECTED. Releases the full held amount back to the customer.',
  })
  @ApiSuccessResponse(
    objectSchema({
      id: integerSchema,
      status: { type: 'string', enum: [BookingStatus.REJECTED] },
      refunded: priceSchema,
    }),
    200,
    'Booking rejected and amount released',
  )
  @ApiErrorResponse(404, 'Booking not found')
  @ApiErrorResponse(409, 'Invalid status transition')
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RejectBookingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.workflowService.reject(id, user, dto.reason);
  }

  @Patch(':id/cancel')
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'Cancel my booking',
    description:
      'Free while PENDING. When ACCEPTED, a cancellation fee is charged from the rental total. Not allowed after delivery.',
  })
  @ApiSuccessResponse(
    objectSchema({
      id: integerSchema,
      status: { type: 'string', enum: [BookingStatus.CANCELLED] },
      cancellationFee: priceSchema,
      refunded: priceSchema,
    }),
    200,
    'Booking cancelled',
  )
  @ApiErrorResponse(404, 'Booking not found')
  @ApiErrorResponse(409, 'Invalid status transition')
  cancel(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.workflowService.cancel(id, user);
  }

  @Patch(':id/deliver')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Hand over the booking to the customer',
    description:
      'ACCEPTED to IN_PROGRESS. Charges rental and service fees to the company wallet. The insurance stays held.',
  })
  @ApiSuccessResponse(
    objectSchema({
      id: integerSchema,
      status: { type: 'string', enum: [BookingStatus.IN_PROGRESS] },
      charged: priceSchema,
      insuranceHeld: priceSchema,
    }),
    200,
    'Booking delivered and rent charged',
  )
  @ApiErrorResponse(404, 'Booking not found')
  @ApiErrorResponse(409, 'Invalid status transition')
  deliver(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.workflowService.deliver(id, user);
  }

  @Patch(':id/return')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Mark the booking as returned',
    description:
      'IN_PROGRESS to RETURNED. Calculates late days and late fee. The fee is deducted from the insurance later, at settlement.',
  })
  @ApiSuccessResponse(
    objectSchema({
      id: integerSchema,
      status: { type: 'string', enum: [BookingStatus.RETURNED] },
      returnedAt: { type: 'string', format: 'date-time' },
      lateDays: integerSchema,
      lateFee: priceSchema,
    }),
    200,
    'Booking returned with late fee details',
  )
  @ApiErrorResponse(404, 'Booking not found')
  @ApiErrorResponse(409, 'Invalid status transition')
  markReturned(@Param('id', ParseIntPipe) id: number) {
    return this.workflowService.markReturned(id);
  }

  @Patch(':id/inspect')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary:
      'Inspect returned items, settle the insurance and close the booking',
    description:
      'RETURNED to COMPLETED in one transaction. Records the inspection, updates stock (damaged and missing), deducts compensation and late fee from the insurance (capped at the insurance amount) and refunds the rest.',
  })
  @ApiSuccessResponse(
    objectSchema({
      id: integerSchema,
      status: { type: 'string', enum: [BookingStatus.COMPLETED] },
      settlement: objectSchema({
        insuranceAmount: priceSchema,
        lateFee: priceSchema,
        compensationTotal: priceSchema,
        deductedCompensation: priceSchema,
        deductedLateFee: priceSchema,
        refunded: priceSchema,
        uncollected: priceSchema,
      }),
    }),
    200,
    'Booking completed with settlement details',
  )
  @ApiErrorResponse(400, 'Inspection does not match the booked items')
  @ApiErrorResponse(404, 'Booking not found')
  @ApiErrorResponse(409, 'Invalid status transition')
  inspect(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: InspectBookingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.workflowService.inspect(id, user, dto);
  }
}
