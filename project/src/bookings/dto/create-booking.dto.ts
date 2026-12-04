import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';
import { QuoteBookingDto } from './quote-booking.dto.js';

export class CreateBookingDto extends QuoteBookingDto {
  @ApiProperty({ example: 1, description: 'Active event type id' })
  @IsInt()
  @Min(1)
  eventTypeId!: number;

  @ApiProperty({
    example: 'Damascus, Mazzeh, Building 5',
    description: 'Event address (required for both delivery and self pickup)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  address!: string;
}
