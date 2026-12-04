import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import {
  ApiErrorResponse,
  ApiPaginatedResponse,
  ApiSuccessResponse,
  objectSchema,
  stringSchema,
  integerSchema,
} from '../common/swagger/api-response.schemas.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { Role } from '../generated/prisma/enums.js';
import { CreateEventTypeDto } from './dto/create-event-type.dto.js';
import { QueryEventTypeDto } from './dto/query-event-type.dto.js';
import { UpdateEventTypeDto } from './dto/update-event-type.dto.js';
import { EventTypesService } from './event-types.service.js';

const eventTypeSchema = objectSchema({
  id: integerSchema,
  name: stringSchema,
  isActive: { type: 'boolean' },
});

@ApiTags('EventTypes')
@ApiBearerAuth()
@Controller('event-types')
export class EventTypesController {
  constructor(private readonly eventTypesService: EventTypesService) {}

  @Get()
  @Auth()
  @ApiOperation({
    summary: 'List event types',
    description:
      'Paginated list. Customers only see active types. Staff may filter by isActive.',
  })
  @ApiPaginatedResponse(eventTypeSchema)
  findAll(@Query() query: QueryEventTypeDto, @CurrentUser() user: AuthUser) {
    return this.eventTypesService.findAll(query, user);
  }

  @Post()
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({ summary: 'Create an event type' })
  @ApiSuccessResponse(eventTypeSchema, 201)
  @ApiErrorResponse(409, 'Name already exists')
  create(@Body() dto: CreateEventTypeDto) {
    return this.eventTypesService.create(dto);
  }

  @Patch(':id')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({ summary: 'Update an event type (name and/or isActive)' })
  @ApiSuccessResponse(eventTypeSchema)
  @ApiErrorResponse(404, 'Event type not found')
  @ApiErrorResponse(409, 'Name already exists')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateEventTypeDto,
  ) {
    return this.eventTypesService.update(id, dto);
  }
}
