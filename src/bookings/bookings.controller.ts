import { Body, Controller, HttpCode,Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { Role } from '../generated/prisma/enums.js';
import { QuoteBookingDto } from './dto/quote-booking.dto.js';
import { QuoteService } from './quote.service.js';
import { CreateBookingDto } from './dto/create-booking.dto.js';
import { BookingsService } from './bookings.service.js';
import { ListBookingsQueryDto } from './dto/list-bookings-query.dto.js';
import { RejectBookingDto } from './dto/reject-booking.dto.js';
import { BookingsWorkflowService } from './bookings-workflow.service.js';
import { InspectBookingDto } from './dto/inspect-booking.dto.js';

@ApiTags('Bookings')
@ApiBearerAuth()
@Controller('bookings')
export class BookingsController {
  constructor(private readonly quoteService: QuoteService, 
    private readonly bookingsService: BookingsService,
  private readonly workflowService: BookingsWorkflowService) { }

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


  @Post()
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'Create a booking request',
    description:
      'Locks stock, re-checks availability, creates a PENDING booking and holds rental + service + insurance from the wallet. Requires an approved identity verification.',
  })
  @ApiResponse({ status: 201, description: 'Booking created and amount held' })
  @ApiResponse({ status: 400, description: 'Invalid input or insufficient balance' })
  @ApiResponse({ status: 403, description: 'Identity not verified' })
  @ApiResponse({ status: 409, description: 'Not enough stock (returns shortages)' })
  create(@Body() dto: CreateBookingDto, @CurrentUser() user: AuthUser) {
    return this.bookingsService.create(dto, user);
  }

  @Get('me')
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'List my bookings',
    description: 'Paginated, optional status and startDate range filters.',
  })
  @ApiResponse({ status: 200, description: 'Paginated list of my bookings' })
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
  @ApiResponse({ status: 200, description: 'Paginated list of bookings' })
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
  @ApiResponse({ status: 200, description: 'Booking details' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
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
  @ApiResponse({ status: 200, description: 'Booking accepted' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Invalid status transition' })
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
  @ApiResponse({ status: 200, description: 'Booking rejected and amount released' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Invalid status transition' })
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
  @ApiResponse({ status: 200, description: 'Booking cancelled' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Invalid status transition' })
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
  @ApiResponse({ status: 200, description: 'Booking delivered and rent charged' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Invalid status transition' })
  deliver(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.workflowService.deliver(id, user);
  }

  @Patch(':id/return')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Mark the booking as returned',
    description:
      'IN_PROGRESS to RETURNED. Calculates late days and late fee. The fee is deducted from the insurance later, at settlement.',
  })
  @ApiResponse({ status: 200, description: 'Booking returned with late fee details' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Invalid status transition' })
  markReturned(@Param('id', ParseIntPipe) id: number) {
    return this.workflowService.markReturned(id);
  }

    @Patch(':id/inspect')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Inspect returned items, settle the insurance and close the booking',
    description:
      'RETURNED to COMPLETED in one transaction. Records the inspection, updates stock (damaged and missing), deducts compensation and late fee from the insurance (capped at the insurance amount) and refunds the rest.',
  })
  @ApiResponse({ status: 200, description: 'Booking completed with settlement details' })
  @ApiResponse({ status: 400, description: 'Inspection does not match the booked items' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Invalid status transition' })
  inspect(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: InspectBookingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.workflowService.inspect(id, user, dto);
  }
}