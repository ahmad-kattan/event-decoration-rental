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
  ApiTags,
} from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { ApiFileUpload } from '../common/decorators/api-file-upload.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import {
  ApiErrorResponse,
  ApiPaginatedResponse,
  ApiSuccessResponse,
  integerSchema,
  objectSchema,
  stringSchema,
} from '../common/swagger/api-response.schemas.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { Role } from '../generated/prisma/enums.js';
import { imageMulterOptions } from '../upload/image-upload.config.js';
import { CreatePackageDto } from './dto/create-package.dto.js';
import { QueryPackageDto } from './dto/query-package.dto.js';
import { UpdatePackageDto } from './dto/update-package.dto.js';
import { PackagesService } from './packages.service.js';

const customerPackageSchema = objectSchema({
  id: integerSchema,
  name: stringSchema,
  description: { type: 'string', nullable: true },
  installationInstructions: { type: 'string', nullable: true },
  dailyPrice: stringSchema,
  imageUrl: { type: 'string', nullable: true },
  items: {
    type: 'array',
    items: objectSchema({
      itemId: integerSchema,
      name: stringSchema,
      quantity: integerSchema,
    }),
  },
});

const staffPackageSchema = objectSchema({
  id: integerSchema,
  name: stringSchema,
  description: { type: 'string', nullable: true },
  installationInstructions: { type: 'string', nullable: true },
  dailyPrice: stringSchema,
  isActive: { type: 'boolean' },
  imageUrl: { type: 'string', nullable: true },
  items: {
    type: 'array',
    items: objectSchema({
      itemId: integerSchema,
      name: stringSchema,
      quantity: integerSchema,
      isActive: { type: 'boolean' },
      totalQuantity: integerSchema,
      maintenanceQuantity: integerSchema,
      damagedQuantity: integerSchema,
      replacementValue: stringSchema,
      dailyPrice: stringSchema,
    }),
  },
});

const packageSchema = {
  oneOf: [customerPackageSchema, staffPackageSchema],
};

@ApiTags('Packages')
@ApiBearerAuth()
@Controller('packages')
export class PackagesController {
  constructor(private readonly packagesService: PackagesService) {}

  @Get()
  @Auth()
  @ApiOperation({
    summary: 'List packages',
    description:
      'Paginated list. Customers only see active packages. Staff may filter by isActive.',
  })
  @ApiPaginatedResponse(packageSchema)
  findAll(@Query() query: QueryPackageDto, @CurrentUser() user: AuthUser) {
    return this.packagesService.findAll(query, user);
  }

  @Post()
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({ summary: 'Create a package with items' })
  @ApiSuccessResponse(staffPackageSchema, 201)
  @ApiErrorResponse(400, 'Invalid package items')
  create(@Body() dto: CreatePackageDto, @CurrentUser() user: AuthUser) {
    return this.packagesService.create(dto, user);
  }

  @Post(':id/image')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @UseInterceptors(FileInterceptor('image', imageMulterOptions))
  @ApiFileUpload('image', { fileDescription: 'JPEG/PNG/WebP' })
  @ApiOperation({ summary: 'Upload or replace package image' })
  @ApiSuccessResponse(staffPackageSchema)
  @ApiErrorResponse(400, 'Image required or invalid')
  @ApiErrorResponse(404, 'Package not found')
  replaceImage(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) {
      throw new BadRequestException('Image is required');
    }
    return this.packagesService.replacePackageImage(id, file, user);
  }

  @Delete(':id/image')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({ summary: 'Remove package image' })
  @ApiSuccessResponse(staffPackageSchema)
  @ApiErrorResponse(404, 'Package or image not found')
  removeImage(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.packagesService.removePackageImage(id, user);
  }

  @Get(':id')
  @Auth()
  @ApiOperation({ summary: 'Get package by id' })
  @ApiSuccessResponse(packageSchema)
  @ApiErrorResponse(404, 'Package not found')
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.packagesService.findOne(id, user);
  }

  @Patch(':id')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Update a package',
    description:
      'If items is sent, it fully replaces package contents. Soft-disable via isActive=false.',
  })
  @ApiSuccessResponse(staffPackageSchema)
  @ApiErrorResponse(400, 'Invalid package items')
  @ApiErrorResponse(404, 'Package not found')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePackageDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.packagesService.update(id, dto, user);
  }
}
