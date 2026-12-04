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
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import {
  ApiPaginatedResponse,
  ApiSuccessResponse,
  objectSchema,
  stringSchema,
  integerSchema,
} from '../common/swagger/api-response.schemas.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { Role } from '../generated/prisma/enums.js';
import { CreateEmployeeDto } from './dto/create-employee.dto.js';
import { ListUsersQueryDto } from './dto/list-users-query.dto.js';
import { UpdateMeDto } from './dto/update-me.dto.js';
import { UsersService } from './users.service.js';

const userSchema = objectSchema({
  id: integerSchema,
  name: stringSchema,
  email: stringSchema,
  phone: { type: 'string', nullable: true },
  role: { type: 'string', enum: Object.values(Role) },
  isActive: { type: 'boolean' },
  createdAt: { type: 'string', format: 'date-time' },
  updatedAt: { type: 'string', format: 'date-time' },
});

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Auth(Role.ADMIN)
  @Post('employees')
  @ApiOperation({
    summary: 'Create an employee (admin only)',
    description:
      'Creates an EMPLOYEE account with a temporary password. No wallet is created. Email/phone must be unique (409).',
  })
  @ApiSuccessResponse(userSchema, 201)
  createEmployee(@Body() dto: CreateEmployeeDto) {
    return this.usersService.createEmployee(dto);
  }

  @Auth(Role.ADMIN)
  @Get()
  @ApiOperation({
    summary: 'List users (admin only)',
    description:
      'Paginated list. Filters: search (name or email), role, isActive. Sort by id, name, email, role or createdAt.',
  })
  @ApiPaginatedResponse(userSchema)
  findAll(@Query() query: ListUsersQueryDto) {
    return this.usersService.findAll(query);
  }

  @Auth()
  @Patch('me')
  @ApiOperation({
    summary: 'Update my profile',
    description: 'Editable fields: name and/or phone only.',
  })
  @ApiSuccessResponse(userSchema)
  updateMe(
    @CurrentUser('userId') userId: number,
    @Body() dto: UpdateMeDto,
  ) {
    return this.usersService.updateMe(userId, dto);
  }

  @Auth(Role.ADMIN)
  @Patch(':id/deactivate')
  @ApiOperation({
    summary: 'Deactivate a user (admin only)',
    description:
      'Sets isActive=false and revokes all active sessions. Cannot deactivate yourself or an ADMIN. Already inactive is a no-op.',
  })
  @ApiSuccessResponse(userSchema)
  deactivate(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('userId') adminId: number,
  ) {
    return this.usersService.deactivate(id, adminId);
  }

  @Auth(Role.ADMIN)
  @Patch(':id/activate')
  @ApiOperation({
    summary: 'Activate a user (admin only)',
    description: 'Sets isActive=true. The user must log in again.',
  })
  @ApiSuccessResponse(userSchema)
  activate(@Param('id', ParseIntPipe) id: number) {
    return this.usersService.activate(id);
  }

  @Auth()
  @Get(':id')
  @ApiOperation({
    summary: 'Get a user by id',
    description:
      'Admins can read any user. Everyone else can only read their own account (403 otherwise).',
  })
  @ApiSuccessResponse(userSchema)
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.usersService.findOne(id, user);
  }
}
