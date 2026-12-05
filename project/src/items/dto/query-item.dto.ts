import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';

export enum ItemSort {
  NEWEST = 'newest',
  MOST_REQUESTED = 'mostRequested',
}

export class QueryItemDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 'crystal' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: ItemSort, default: ItemSort.NEWEST })
  @IsOptional()
  @IsEnum(ItemSort)
  sort?: ItemSort;
}
