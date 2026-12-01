import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Auth } from '../common/decorators/auth.decorator.js';
import { ApiFileUpload } from '../common/decorators/api-file-upload.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { Role } from '../generated/prisma/enums.js';
import { imageMulterOptions } from '../upload/image-upload.config.js';

import { VerificationService } from './verification.service.js';
import { QueryVerificationDto } from './dto/query_verification.dto.js';
import { RejectVerificationDto } from './dto/reject_verification.dto.js';

@ApiTags('Verification')
@ApiBearerAuth()
@Controller('verification')
export class VerificationController {
  constructor(private readonly verificationService: VerificationService) {}

  // ---------- Customer ----------

  @Post()
  @Auth(Role.CUSTOMER)
  @UseInterceptors(FileInterceptor('image', imageMulterOptions))
  @ApiFileUpload('image', { fileDescription: 'ID image (JPEG/PNG/WebP)' })
  @ApiOperation({
    summary: 'Submit an identity verification request',
    description:
      'Customers only. Creates a PENDING request waiting for staff review. ' +
      'The image is stored privately and is only visible to staff. ' +
      'Not allowed if the account is already verified or a request is already pending.',
  })
  @ApiResponse({ status: 201, description: 'Request created (PENDING)' })
  @ApiResponse({ status: 400, description: 'Image required or invalid' })
  @ApiResponse({
    status: 409,
    description: 'Account already verified or a request is already pending',
  })
  submit(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.verificationService.submit(user.userId, file);
  }

  @Get('me')
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'Get my verification status',
    description:
      'Returns the latest request status: NONE (no request yet), PENDING, APPROVED or REJECTED. ' +
      'rejectReason is included when the request was rejected.',
  })
  @ApiResponse({ status: 200, description: 'Current verification status' })
  myStatus(@CurrentUser() user: AuthUser) {
    return this.verificationService.getMyStatus(user.userId);
  }

  // ---------- Staff ----------

  @Get()
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'List verification requests',
    description:
      'Paginated list, oldest first. Defaults to PENDING requests; filter with status.',
  })
  @ApiResponse({ status: 200, description: 'Paginated list of requests' })
  list(@Query() query: QueryVerificationDto) {
    return this.verificationService.list(query);
  }

  @Get(':id/image')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiProduces('image/jpeg', 'image/png', 'image/webp')
  @ApiOperation({
    summary: 'View the ID image of a request',
    description:
      'Streams the private image file. Staff only, never cached (Cache-Control: private, no-store).',
  })
  @ApiResponse({ status: 200, description: 'Image file' })
  @ApiResponse({ status: 404, description: 'Request or image file not found' })
  image(
    @Param('id', ParseIntPipe) id: number,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return this.verificationService.getImage(id);
  }

  @Patch(':id/approve')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Approve a verification request',
    description:
      'Marks the request APPROVED. The customer account becomes verified and can submit bookings. ' +
      'Only PENDING requests can be reviewed.',
  })
  @ApiResponse({ status: 200, description: 'Request approved' })
  @ApiResponse({ status: 404, description: 'Request not found' })
  @ApiResponse({ status: 409, description: 'Request was already reviewed' })
  approve(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.verificationService.approve(id, user.userId);
  }

  @Patch(':id/reject')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Reject a verification request',
    description:
      'Marks the request REJECTED with a required reason shown to the customer. ' +
      'The customer can then submit a new request. Only PENDING requests can be reviewed.',
  })
  @ApiResponse({ status: 200, description: 'Request rejected' })
  @ApiResponse({ status: 400, description: 'Reject reason missing or too short' })
  @ApiResponse({ status: 404, description: 'Request not found' })
  @ApiResponse({ status: 409, description: 'Request was already reviewed' })
  reject(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
    @Body() dto: RejectVerificationDto,
  ) {
    return this.verificationService.reject(id, user.userId, dto.reason);
  }
}
