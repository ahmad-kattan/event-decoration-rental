import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class DashboardRangeQueryDto {
  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'Start date (inclusive). Default: 29 days before "to"',
  })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'from must be in YYYY-MM-DD format' })
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'End date (inclusive). Default: today (UTC)',
  })
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'to must be in YYYY-MM-DD format' })
  to?: string;
}
