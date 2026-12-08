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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { ApiFileUpload } from '../common/decorators/api-file-upload.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import {
  ApiPaginatedResponse,
  ApiErrorResponse,
  ApiSuccessResponse,
  integerSchema,
  objectSchema,
  stringSchema,
} from '../common/swagger/api-response.schemas.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { Role } from '../generated/prisma/enums.js';
import { imageMulterOptions } from '../upload/image-upload.config.js';
import { CreateItemDto } from './dto/create-item.dto.js';
import { QueryItemDto } from './dto/query-item.dto.js';
import { UpdateItemDto } from './dto/update-item.dto.js';
import { ItemsService } from './items.service.js';

export const customerItemSchema = objectSchema({
  id: integerSchema,
  name: stringSchema,
  description: { type: 'string', nullable: true },
  dailyPrice: stringSchema,
  deliveryInstallFee: stringSchema,
  installationInstructions: { type: 'string', nullable: true },
  imageUrl: { type: 'string', nullable: true },
});

const staffItemSchema = objectSchema({
  id: integerSchema,
  name: stringSchema,
  description: { type: 'string', nullable: true },
  installationInstructions: { type: 'string', nullable: true },
  dailyPrice: stringSchema,
  replacementValue: stringSchema,
  deliveryInstallFee: stringSchema,
  totalQuantity: integerSchema,
  maintenanceQuantity: integerSchema,
  damagedQuantity: integerSchema,
  isActive: { type: 'boolean' },
  imageUrl: { type: 'string', nullable: true },
});

const itemSchema = { oneOf: [customerItemSchema, staffItemSchema] };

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
  @ApiPaginatedResponse(itemSchema)
  findAll(@Query() query: QueryItemDto, @CurrentUser() user: AuthUser) {
    return this.itemsService.findAll(query, user);
  }

 

  @Post()
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({ summary: 'Create an item' })
  @ApiSuccessResponse(staffItemSchema, 201)
  @ApiErrorResponse(400, 'Invalid quantities')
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
  @ApiSuccessResponse(staffItemSchema)
  @ApiErrorResponse(400, 'Image required or invalid type/size')
  @ApiErrorResponse(404, 'Item not found')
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
  @ApiSuccessResponse(staffItemSchema)
  @ApiErrorResponse(404, 'Item or image not found')
  removeImage(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.itemsService.removeItemImage(id, user);
  }

  @Get(':id')
  @Auth()
  @ApiOperation({ summary: 'Get item by id' })
  @ApiSuccessResponse(itemSchema)
  @ApiErrorResponse(404, 'Item not found')
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.itemsService.findOne(id, user);
  }

 

  @Patch(':id')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Update an item (including soft-disable via isActive)',
  })
  @ApiSuccessResponse(staffItemSchema)
  @ApiErrorResponse(400, 'Invalid quantities')
  @ApiErrorResponse(404, 'Item not found')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateItemDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.itemsService.update(id, dto, user);
  }
}
