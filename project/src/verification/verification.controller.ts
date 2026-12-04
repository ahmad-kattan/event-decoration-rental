import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileFieldsInterceptor,
  FileInterceptor,
} from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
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
import {
  identityImagesMulterOptions,
  imageMulterOptions,
} from '../upload/image-upload.config.js';

import { IdImageSide, VerificationService } from './verification.service.js';
import { QueryVerificationDto } from './dto/query_verification.dto.js';
import { RejectVerificationDto } from './dto/reject_verification.dto.js';

const verificationSchema = objectSchema({
  id: integerSchema,
  userId: integerSchema,
  status: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED'] },
  reviewedById: { type: 'integer', nullable: true },
  reviewedAt: { type: 'string', format: 'date-time', nullable: true },
  rejectReason: { type: 'string', nullable: true },
  createdAt: { type: 'string', format: 'date-time' },
  user: objectSchema({
    id: integerSchema,
    name: stringSchema,
    email: stringSchema,
    phone: { type: 'string', nullable: true },
  }),
  frontImageUrl: stringSchema,
  backImageUrl: stringSchema,
});

@ApiTags('Verification')
@ApiBearerAuth()
@Controller('verification')
export class VerificationController {
  constructor(private readonly verificationService: VerificationService) {}

  // ---------- Customer ----------

  @Post()
  @Auth(Role.CUSTOMER)
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'front', maxCount: 1 },
        { name: 'back', maxCount: 1 },
      ],
      identityImagesMulterOptions,
    ),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['front', 'back'],
      properties: {
        front: {
          type: 'string',
          format: 'binary',
          description: 'ID front side (JPEG/PNG/WebP)',
        },
        back: {
          type: 'string',
          format: 'binary',
          description: 'ID back side (JPEG/PNG/WebP)',
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Submit an identity verification request',
    description:
      'Customers only. Creates a PENDING request waiting for staff review. ' +
      'Both sides of the ID (front and back) are required. ' +
      'The images are stored privately and are only visible to staff. ' +
      'Not allowed if the account is already verified or a request is already pending.',
  })
  @ApiSuccessResponse(
    objectSchema({
      id: integerSchema,
      status: { type: 'string', enum: ['PENDING'] },
      createdAt: { type: 'string', format: 'date-time' },
    }),
    201,
    'Request created (PENDING)',
  )
  @ApiResponse({
    status: 400,
    description: 'Front or back image missing or invalid',
  })
  @ApiResponse({
    status: 409,
    description: 'Account already verified or a request is already pending',
  })
  submit(
    @CurrentUser() user: AuthUser,
    @UploadedFiles()
    files:
      | { front?: Express.Multer.File[]; back?: Express.Multer.File[] }
      | undefined,
  ) {
    return this.verificationService.submit(user.userId, files);
  }
  @Get('me')
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'Get my verification status',
    description:
      'Returns the latest request status: NONE (no request yet), PENDING, APPROVED or REJECTED. ' +
      'rejectReason is included when the request was rejected.',
  })
  @ApiSuccessResponse(
    {
      oneOf: [
        objectSchema({
          status: { type: 'string', enum: ['NONE'] },
        }),
        objectSchema({
          status: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED'] },
          rejectReason: { type: 'string', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          reviewedAt: { type: 'string', format: 'date-time', nullable: true },
        }),
      ],
    },
    200,
    'Current verification status',
  )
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
  @ApiPaginatedResponse(verificationSchema, 'Paginated list of requests')
  list(@Query() query: QueryVerificationDto) {
    return this.verificationService.list(query);
  }

  @Get(':id/image/:side')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiProduces('image/jpeg', 'image/png', 'image/webp')
  @ApiParam({ name: 'side', enum: IdImageSide })
  @ApiOperation({
    summary: 'View one side of the ID image',
    description:
      'Streams the private image file (side = front or back). Staff only, never cached (Cache-Control: private, no-store).',
  })
  @ApiResponse({
    status: 200,
    description: 'Image file',
    content: {
      'image/jpeg': { schema: { type: 'string', format: 'binary' } },
      'image/png': { schema: { type: 'string', format: 'binary' } },
      'image/webp': { schema: { type: 'string', format: 'binary' } },
    },
  })
  @ApiErrorResponse(400, 'side must be front or back')
  @ApiErrorResponse(404, 'Request or image file not found')
  image(
    @Param('id', ParseIntPipe) id: number,
    @Param('side', new ParseEnumPipe(IdImageSide)) side: IdImageSide,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return this.verificationService.getImage(id, side);
  }

  @Patch(':id/approve')
  @Auth(Role.EMPLOYEE, Role.ADMIN)
  @ApiOperation({
    summary: 'Approve a verification request',
    description:
      'Marks the request APPROVED. The customer account becomes verified and can submit bookings. ' +
      'Only PENDING requests can be reviewed.',
  })
  @ApiSuccessResponse(verificationSchema, 200, 'Request approved')
  @ApiErrorResponse(404, 'Request not found')
  @ApiErrorResponse(409, 'Request was already reviewed')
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
  @ApiSuccessResponse(verificationSchema, 200, 'Request rejected')
  @ApiErrorResponse(400, 'Reject reason missing or too short')
  @ApiErrorResponse(404, 'Request not found')
  @ApiErrorResponse(409, 'Request was already reviewed')
  reject(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
    @Body() dto: RejectVerificationDto,
  ) {
    return this.verificationService.reject(id, user.userId, dto.reason);
  }
}
