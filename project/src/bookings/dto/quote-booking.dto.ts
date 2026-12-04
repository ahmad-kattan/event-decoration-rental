import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsPositive,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { Fulfillment } from '../../generated/prisma/enums.js';

export class BookingItemInputDto {
  @ApiProperty({ example: 3 })
  @IsInt()
  @IsPositive()
  itemId: number;

  @ApiProperty({ example: 10, minimum: 1 })
  @IsInt()
  @Min(1)
  quantity: number;
}

/** Shared input for quote and (later) create booking. */
export class QuoteBookingDto {
  @ApiProperty({
    example: '2026-12-10',
    description: 'Pickup date (YYYY-MM-DD)',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be YYYY-MM-DD' })
  startDate: string;

  @ApiProperty({
    example: '2026-12-12',
    description: 'Return date (YYYY-MM-DD), inclusive',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'endDate must be YYYY-MM-DD' })
  endDate: string;

  @ApiProperty({ enum: Fulfillment })
  @IsEnum(Fulfillment)
  fulfillment: Fulfillment;

  @ApiPropertyOptional({
    type: [BookingItemInputDto],
    description: 'Individual items',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BookingItemInputDto)
  @ArrayUnique((o: BookingItemInputDto) => o.itemId, {
    message: 'Each item can appear only once',
  })
  items?: BookingItemInputDto[];

  @ApiPropertyOptional({
    type: [Number],
    example: [1],
    description: 'Ready-made packages (one of each)',
  })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @IsPositive({ each: true })
  @ArrayUnique()
  packageIds?: number[];
}
