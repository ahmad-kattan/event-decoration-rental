import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiErrorResponse,
  ApiPaginatedResponse,
  ApiSuccessResponse,
} from '../common/swagger/api-response.schemas.js';
import { QueryPackageDto } from './dto/query-package.dto.js';
import { customerPackageSchema } from './packages.controller.js';
import { PackagesService } from './packages.service.js';

@ApiTags('Public catalog')
@Controller('public/packages')
export class PublicPackagesController {
  constructor(private readonly packagesService: PackagesService) {}

  @Get()
  @ApiOperation({
    summary: 'List packages (public, no login)',
    description: 'Active packages with their items (name and quantity only).',
  })
  @ApiPaginatedResponse(customerPackageSchema)
  findAll(@Query() query: QueryPackageDto) {
    return this.packagesService.findAllPublic(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a package by id (public, no login)' })
  @ApiSuccessResponse(customerPackageSchema)
  @ApiErrorResponse(404, 'Package not found')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.packagesService.findOnePublic(id);
  }
}