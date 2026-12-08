import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiErrorResponse,
  ApiPaginatedResponse,
  ApiSuccessResponse,
} from '../common/swagger/api-response.schemas.js';
import { QueryItemDto } from './dto/query-item.dto.js';

import { ItemsService } from './items.service.js';
import { customerItemSchema } from './items.controller.js';

@ApiTags('Public catalog')
@Controller('public/items')
export class PublicItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  @Get()
  @ApiOperation({
    summary: 'List items (public, no login)',
    description:
      'Active items with public fields only: no stock quantities and no replacement value.',
  })
  @ApiPaginatedResponse(customerItemSchema)
  findAll(@Query() query: QueryItemDto) {
    return this.itemsService.findAllPublic(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an item by id (public, no login)' })
  @ApiSuccessResponse(customerItemSchema)
  @ApiErrorResponse(404, 'Item not found')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.itemsService.findOnePublic(id);
  }
}