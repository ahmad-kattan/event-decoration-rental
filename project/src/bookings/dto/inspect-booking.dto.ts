import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class InspectionLineDto {
  @ApiProperty({ example: 3 })
  @IsInt()
  @Min(1)
  itemId!: number;

  @ApiProperty({ example: 8, description: 'Returned in good condition' })
  @IsInt()
  @Min(0)
  okQuantity!: number;

  @ApiPropertyOptional({ example: 1, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  damagedQuantity?: number;

  @ApiPropertyOptional({ example: 1, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  missingQuantity?: number;

  @ApiPropertyOptional({
    example: 40,
    default: 0,
    description:
      'Compensation for this item. Max: replacementValue x (damaged + missing)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999)
  compensationAmount?: number;

  @ApiPropertyOptional({ example: 'Broken leg on one chair' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class InspectBookingDto {
  @ApiProperty({
    type: [InspectionLineDto],
    description: 'One line for every item in the booking',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InspectionLineDto)
  items!: InspectionLineDto[];
}
