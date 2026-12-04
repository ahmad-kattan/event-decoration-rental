import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNumber, Max, Min } from 'class-validator';

export class TopupDto {
  @ApiProperty({ example: 100.5, minimum: 1, maximum: 10000 })
  @Transform(({ value }) => {
    if (typeof value === 'number') return value;
    // if (typeof value === 'string' && value.trim() !== '') {
    //   const n = Number(value);
    //   return Number.isFinite(n) ? n : value;
    // }
    return value;
  })
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'amount must have at most 2 decimal places' },
  )
  @Min(1)
  @Max(10000)
  amount: number;
}
