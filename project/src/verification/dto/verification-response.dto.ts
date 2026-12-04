import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VerificationStatus } from '../../generated/prisma/enums.js';

export class VerificationSubmitResponseDto {
  @ApiProperty({ example: 12 })
  id: number;

  @ApiProperty({
    enum: VerificationStatus,
    example: VerificationStatus.PENDING,
  })
  status: VerificationStatus;

  @ApiProperty({ example: '2026-11-30T09:15:00.000Z' })
  createdAt: Date;
}

export class MyVerificationStatusDto {
  @ApiProperty({
    enum: ['NONE', ...Object.values(VerificationStatus)],
    example: 'NONE',
    description: 'NONE = لم يرسل العميل أي طلب بعد',
  })
  status: 'NONE' | VerificationStatus;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'الصورة غير واضحة، أعد رفعها',
    description: 'يظهر فقط عند الرفض',
  })
  rejectReason?: string | null;

  @ApiPropertyOptional({ example: '2026-11-30T09:15:00.000Z' })
  createdAt?: Date;

  @ApiPropertyOptional({ type: Date, nullable: true })
  reviewedAt?: Date | null;
}

export class VerificationUserDto {
  @ApiProperty({ example: 5 })
  id: number;

  @ApiProperty({ example: 'Ahmad' })
  name: string;

  @ApiProperty({ example: 'ahmad@example.com' })
  email: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+963900000000',
  })
  phone?: string | null;
}

export class VerificationItemDto {
  @ApiProperty({ example: 12 })
  id: number;

  @ApiProperty({ example: 5 })
  userId: number;

  @ApiProperty({ enum: VerificationStatus })
  status: VerificationStatus;

  @ApiPropertyOptional({ type: String, nullable: true })
  rejectReason?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'الموظف الذي راجع الطلب',
  })
  reviewedById?: number | null;

  @ApiPropertyOptional({ type: Date, nullable: true })
  reviewedAt?: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({
    example: '/verification/12/image/front',
    description: 'رابط صورة الوجه الأمامي المحمي (يحتاج توكن موظف أو أدمن)',
  })
  frontImageUrl: string;

  @ApiProperty({
    example: '/verification/12/image/back',
    description: 'رابط صورة الوجه الخلفي المحمي (يحتاج توكن موظف أو أدمن)',
  })
  backImageUrl: string;

  @ApiProperty({ type: VerificationUserDto })
  user: VerificationUserDto;
}

export class PaginationMetaDto {
  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 10 })
  limit: number;

  @ApiProperty({ example: 37 })
  total: number;

  @ApiProperty({ example: 4 })
  totalPages: number;
}

export class VerificationListResponseDto {
  @ApiProperty({ type: [VerificationItemDto] })
  data: VerificationItemDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta: PaginationMetaDto;
}
