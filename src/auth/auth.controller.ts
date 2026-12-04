import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Auth } from '../common/decorators/auth.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import { LoginThrottlerGuard } from '../common/guards/login-throttler.guard.js';
import {
  ApiSuccessResponse,
  arraySchema,
  objectSchema,
  stringSchema,
  integerSchema,
} from '../common/swagger/api-response.schemas.js';
import { Role } from '../generated/prisma/enums.js';
import { AuthService } from './auth.service.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/LoginDto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { RegisterDto } from './dto/register.dto.js';

const userSchema = objectSchema({
  id: integerSchema,
  name: stringSchema,
  email: stringSchema,
  phone: { type: 'string', nullable: true },
  role: { type: 'string', enum: Object.values(Role) },
});

const messageSchema = objectSchema({ message: stringSchema });

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Throttle({ default: { limit: 3, ttl: 3_600_000 } })
  @Post('register')
  @ApiOperation({
    summary: 'Create a customer account',
    description:
      'Creates a CUSTOMER account with an empty wallet. Email must be unique (409). Limited to 3 per hour per IP.',
  })
  @ApiSuccessResponse(
    objectSchema({
      message: stringSchema,
      user: objectSchema({
        ...userSchema.properties,
        createdAt: { type: 'string', format: 'date-time' },
      }),
    }),
    201,
  )
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @UseGuards(LoginThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Log in',
    description:
      'Returns access_token (15 minutes) and refresh_token (7 days) for this device. 5 attempts per minute. An inactive account gets 403.',
  })
  @ApiSuccessResponse(
    objectSchema({
      access_token: stringSchema,
      refresh_token: stringSchema,
      user: userSchema,
      session_id: integerSchema,
    }),
  )
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, {
      deviceType: req.headers['user-agent']?.slice(0, 100),
      ipAddress: req.ip,
    });
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Renew tokens',
    description:
      'Send the refresh_token in the body to get a new pair. Each refresh token works once; reusing an old one revokes every session of the user (401).',
  })
  @ApiSuccessResponse(
    objectSchema({
      access_token: stringSchema,
      refresh_token: stringSchema,
    }),
  )
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refreshToken(dto.refresh_token);
  }

  @Auth()
  @Get('profile')
  @ApiOperation({ summary: 'Get my profile' })
  @ApiSuccessResponse(
    objectSchema({
      ...userSchema.properties,
      isActive: { type: 'boolean' },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
      verificationStatus: {
        type: 'string',
        enum: ['NONE', 'PENDING', 'APPROVED', 'REJECTED'],
      },
    }),
  )
  getProfile(@CurrentUser('userId') userId: number) {
    return this.authService.getMyProfile(userId);
  }

  @Auth(Role.EMPLOYEE)
  @Patch('change-password')
  @ApiOperation({
    summary: 'Change password (employee only)',
    description:
      'Verifies the current password, updates the hash, and revokes all other sessions.',
  })
  @ApiSuccessResponse(messageSchema)
  changePassword(
    @CurrentUser('userId') userId: number,
    @CurrentUser('sid') sid: number,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(userId, sid, dto);
  }

  @Auth()
  @Post('logout')
  @ApiOperation({ summary: 'Log out this device' })
  @ApiSuccessResponse(messageSchema)
  logout(
    @CurrentUser('userId') userId: number,
    @CurrentUser('sid') sid: number,
  ) {
    return this.authService.revokeSession(userId, sid);
  }

  @Auth()
  @Post('logout-others')
  @ApiOperation({ summary: 'Log out all other devices' })
  @ApiSuccessResponse(
    objectSchema({
      message: stringSchema,
      revokedSessions: integerSchema,
    }),
  )
  logoutOthers(
    @CurrentUser('userId') userId: number,
    @CurrentUser('sid') sid: number,
  ) {
    return this.authService.logoutOthers(userId, sid);
  }

  @Auth()
  @Post('logout-all')
  @ApiOperation({ summary: 'Log out all devices' })
  @ApiSuccessResponse(
    objectSchema({
      message: stringSchema,
      revokedSessions: integerSchema,
    }),
  )
  logoutAll(@CurrentUser('userId') userId: number) {
    return this.authService.logoutAll(userId);
  }

  @Auth()
  @Get('sessions')
  @ApiOperation({
    summary: 'List my active devices',
    description:
      'Device type, IP and login time. isCurrent marks the device making this request.',
  })
  @ApiSuccessResponse(
    arraySchema(
      objectSchema({
        id: integerSchema,
        deviceType: { type: 'string', nullable: true },
        ipAddress: { type: 'string', nullable: true },
        loginTime: { type: 'string', format: 'date-time' },
        isCurrent: { type: 'boolean' },
      }),
    ),
  )
  listSessions(
    @CurrentUser('userId') userId: number,
    @CurrentUser('sid') sid: number,
  ) {
    return this.authService.listSessions(userId, sid);
  }

  @Auth()
  @Delete('sessions/:id')
  @ApiOperation({ summary: 'Log out one device by session id' })
  @ApiSuccessResponse(messageSchema)
  logoutSession(
    @CurrentUser('userId') userId: number,
    @Param('id', ParseIntPipe) sessionId: number,
  ) {
    return this.authService.revokeSession(userId, sessionId);
  }
}
