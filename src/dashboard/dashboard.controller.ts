import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { Role } from '../generated/prisma/enums.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardRangeQueryDto } from './dto/dashboard-range-query.dto.js';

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
  @ApiResponse({ status: 200, description: 'Employee dashboard numbers' })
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
  @ApiResponse({ status: 200, description: 'Admin dashboard numbers' })
  @ApiResponse({ status: 400, description: 'Invalid date range' })
  admin(@Query() query: DashboardRangeQueryDto) {
    return this.dashboardService.admin(query);
  }

  @Get('customer')
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'Customer dashboard',
    description: 'My active bookings and my wallet balance.',
  })
  @ApiResponse({ status: 200, description: 'Customer dashboard' })
  customer(@CurrentUser() user: AuthUser) {
    return this.dashboardService.customer(user);
  }
}