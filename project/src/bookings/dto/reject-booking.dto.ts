import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class RejectBookingDto {
  @ApiPropertyOptional({
    example: 'Items are not available on the requested dates',
    description: 'Shown to the customer',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
