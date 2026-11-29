import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { ApiFileUpload } from '../common/decorators/api-file-upload.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { Role } from '../generated/prisma/enums.js';
import { imageMulterOptions } from '../upload/image-upload.config.js';
import { CreateItemDto } from './dto/create-item.dto.js';
import { QueryItemDto } from './dto/query-item.dto.js';
import { UpdateItemDto } from './dto/update-item.dto.js';
import { ItemsService } from './items.service.js';

@ApiTags('Items')
@ApiBearerAuth()
@Controller('items')
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  @Get()
  @Auth()
  @ApiOperation({
    summary: 'List items',
    description:
      'Paginated catalog. Customers only see active items with public fields. Staff see operational fields and may filter by isActive.',
  })
  findAll(@Query() query: QueryItemDto, @CurrentUser() user: AuthUser) {
    return this.itemsService.findAll(query, user);
  }

  @Post()
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({ summary: 'Create an item' })
  @ApiResponse({ status: 400, description: 'Invalid quantities' })
  create(@Body() dto: CreateItemDto, @CurrentUser() user: AuthUser) {
    return this.itemsService.create(dto, user);
  }

  @Post(':id/image')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @UseInterceptors(FileInterceptor('image', imageMulterOptions))
  @ApiFileUpload('image', {
    fileDescription: 'JPEG/PNG/WebP',
  })
  @ApiOperation({ summary: 'Upload or replace item image' })
  @ApiResponse({ status: 400, description: 'Image required or invalid type/size' })
  @ApiResponse({ status: 404, description: 'Item not found' })
  replaceImage(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) {
      throw new BadRequestException('Image is required');
    }
    return this.itemsService.replaceItemImage(id, file, user);
  }

  @Delete(':id/image')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({ summary: 'Remove item image' })
  @ApiResponse({ status: 404, description: 'Item or image not found' })
  removeImage(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.itemsService.removeItemImage(id, user);
  }

  @Get(':id')
  @Auth()
  @ApiOperation({ summary: 'Get item by id' })
  @ApiResponse({ status: 404, description: 'Item not found' })
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.itemsService.findOne(id, user);
  }

  @Patch(':id')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({ summary: 'Update an item (including soft-disable via isActive)' })
  @ApiResponse({ status: 400, description: 'Invalid quantities' })
  @ApiResponse({ status: 404, description: 'Item not found' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateItemDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.itemsService.update(id, dto, user);
  }
}
