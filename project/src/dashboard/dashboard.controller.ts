import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import {
  ApiErrorResponse,
  ApiSuccessResponse,
  arraySchema,
  integerSchema,
  objectSchema,
  stringSchema,
} from '../common/swagger/api-response.schemas.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import {
  BookingStatus,
  Role,
  WalletTransactionType,
} from '../generated/prisma/enums.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardRangeQueryDto } from './dto/dashboard-range-query.dto.js';

const revenueTransactionTypes = [
  WalletTransactionType.RENT_CHARGE,
  WalletTransactionType.CANCEL_FEE,
  WalletTransactionType.LATE_FEE,
  WalletTransactionType.COMPENSATION,
];

const employeeDashboardSchema = objectSchema({
  date: { type: 'string', format: 'date' },
  pendingBookings: integerSchema,
  deliveriesToday: integerSchema,
  returnsToday: integerSchema,
  lateReturns: integerSchema,
  pendingVerifications: integerSchema,
  lowStock: objectSchema({
    threshold: integerSchema,
    items: arraySchema(
      objectSchema({
        itemId: integerSchema,
        name: stringSchema,
        available: integerSchema,
        usable: integerSchema,
      }),
    ),
  }),
});

const adminDashboardSchema = objectSchema({
  range: objectSchema({
    from: { type: 'string', format: 'date' },
    to: { type: 'string', format: 'date' },
  }),
  revenue: objectSchema({
    total: stringSchema,
    byType: {
      type: 'object',
      additionalProperties: stringSchema,
      properties: Object.fromEntries(
        revenueTransactionTypes.map((type) => [type, stringSchema]),
      ),
    },
  }),
  bookingsByStatus: {
    type: 'object',
    additionalProperties: integerSchema,
    properties: Object.fromEntries(
      Object.values(BookingStatus).map((status) => [status, integerSchema]),
    ),
  },
  topItems: arraySchema(
    objectSchema({
      itemId: integerSchema,
      name: stringSchema,
      quantity: integerSchema,
    }),
  ),
  newCustomers: integerSchema,
});

const customerDashboardSchema = objectSchema({
  wallet: objectSchema({
    availableBalance: stringSchema,
    heldBalance: stringSchema,
  }),
  activeBookings: objectSchema({
    count: integerSchema,
    items: arraySchema(
      objectSchema({
        id: integerSchema,
        status: { type: 'string', enum: Object.values(BookingStatus) },
        startDate: { type: 'string', format: 'date' },
        endDate: { type: 'string', format: 'date' },
        fulfillment: { type: 'string', enum: ['DELIVERY', 'SELF_PICKUP'] },
        eventType: objectSchema({ id: integerSchema, name: stringSchema }),
        total: stringSchema,
      }),
    ),
  }),
});

@ApiTags('Dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('employee')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Employee dashboard',
    description:
      'Pending bookings, deliveries and returns due today, late returns, pending identity verifications and items running low on stock today.',
  })
  @ApiSuccessResponse(
    employeeDashboardSchema,
    200,
    'Employee dashboard numbers',
  )
  employee() {
    return this.dashboardService.employee();
  }

  @Get('admin')
  @Auth(Role.ADMIN)
  @ApiOperation({
    summary: 'Admin dashboard',
    description:
      'Revenue (company wallet only), bookings by status, top rented items and new customers for a date range (inclusive). Default range: last 30 days.',
  })
  @ApiSuccessResponse(adminDashboardSchema, 200, 'Admin dashboard numbers')
  @ApiErrorResponse(400, 'Invalid date range')
  admin(@Query() query: DashboardRangeQueryDto) {
    return this.dashboardService.admin(query);
  }

  @Get('customer')
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'Customer dashboard',
    description: 'My active bookings and my wallet balance.',
  })
  @ApiSuccessResponse(customerDashboardSchema, 200, 'Customer dashboard')
  customer(@CurrentUser() user: AuthUser) {
    return this.dashboardService.customer(user);
  }
}
