
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { createReadStream, existsSync } from 'fs';
import { extname } from 'path';
import { PrismaService } from '../prisma/prisma.service.js';
import { UploadService } from '../upload/upload.service.js';
import { VerificationStatus } from '../generated/prisma/enums.js';
import { QueryVerificationDto } from './dto/query_verification.dto.js';

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
} as const;

@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: UploadService,
  ) {}

  // ---------- Customer ----------

  async submit(userId: number, file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('Image is required');
    }

    // Check before writing any file to disk
    const existing = await this.prisma.identityVerification.findFirst({
      where: {
        userId,
        status: {
          in: [
            VerificationStatus.PENDING,
            VerificationStatus.APPROVED,
          ],
        },
      },
      select: { status: true },
    });

    if (existing?.status === VerificationStatus.APPROVED) {
      throw new ConflictException(
        'Your account is already verified',
      );
    }

    if (existing?.status === VerificationStatus.PENDING) {
      throw new ConflictException(
        'You already have a pending verification request',
      );
    }

    const imagePath = await this.uploads.save(
      file,
      'private',
      'identity',
    );

    try {
      const record = await this.prisma.identityVerification.create({
        data: { userId, imagePath },
        select: {
          id: true,
          status: true,
          createdAt: true,
        },
      });

      return record;
    } catch (err: any) {
      // Cleanup: do not leave an orphan file
      await this.uploads.delete(imagePath, 'private');

      // P2002 = partial unique index violation (concurrent requests)
      if (err?.code === 'P2002') {
        throw new ConflictException(
          'You already have a pending verification request',
        );
      }

      throw err;
    }
  }

  async getMyStatus(userId: number) {
    const last = await this.prisma.identityVerification.findFirst({
      where: { userId },
      orderBy: { id: 'desc' },
      select: {
        status: true,
        rejectReason: true,
        createdAt: true,
        reviewedAt: true,
      },
    });

    return last ?? { status: 'NONE' as const };
  }

  // ---------- Internal (Booking service, Profile) ----------

  async isVerified(userId: number): Promise<boolean> {
    const count = await this.prisma.identityVerification.count({
      where: {
        userId,
        status: VerificationStatus.APPROVED,
      },
    });

    return count > 0;
  }

  async getStatus(
    userId: number,
  ): Promise<VerificationStatus | 'NONE'> {
    const last = await this.prisma.identityVerification.findFirst({
      where: { userId },
      orderBy: { id: 'desc' },
      select: { status: true },
    });

    return last?.status ?? 'NONE';
  }

  // ---------- Employee / Admin ----------

  async list(query: QueryVerificationDto) {
    const {
      page = 1,
      limit = 10,
      status = VerificationStatus.PENDING,
    } = query;

    const where = { status };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.identityVerification.findMany({
        where,
        orderBy: { createdAt: 'asc' }, // Oldest first
        skip: (page - 1) * limit,
        take: limit,
        include: {
          user: {
            select: USER_SELECT,
          },
        },
      }),

      this.prisma.identityVerification.count({ where }),
    ]);

    return {
      data: items.map((r) => this.toResponse(r)),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getImage(id: number) {
    const record = await this.prisma.identityVerification.findUnique({
      where: { id },
      select: { imagePath: true },
    });

    if (!record) {
      throw new NotFoundException(
        'Verification request not found',
      );
    }

    const absolutePath = this.uploads.resolvePath(
      record.imagePath,
      'private',
    );

    if (!existsSync(absolutePath)) {
      throw new NotFoundException(
        'Verification image file not found',
      );
    }

    const contentType =
      MIME_BY_EXT[extname(absolutePath).toLowerCase()] ??
      'application/octet-stream';

    return new StreamableFile(
      createReadStream(absolutePath),
      { type: contentType },
    );
  }

  approve(id: number, reviewerId: number) {
    return this.review(
      id,
      reviewerId,
      VerificationStatus.APPROVED,
    );
  }

  reject(id: number, reviewerId: number, reason: string) {
    return this.review(
      id,
      reviewerId,
      VerificationStatus.REJECTED,
      reason,
    );
  }

  // ---------- Internal ----------

  private async review(
    id: number,
    reviewerId: number,
    status: VerificationStatus,
    rejectReason?: string,
  ) {
    // Conditional update: prevent two employees from reviewing
    // the same pending request simultaneously
    const { count } =
      await this.prisma.identityVerification.updateMany({
        where: {
          id,
          status: VerificationStatus.PENDING,
        },
        data: {
          status,
          reviewedById: reviewerId,
          reviewedAt: new Date(),
          rejectReason: rejectReason ?? null,
        },
      });

    if (count === 0) {
      const exists =
        await this.prisma.identityVerification.findUnique({
          where: { id },
          select: { id: true },
        });

      if (!exists) {
        throw new NotFoundException(
          'Verification request not found',
        );
      }

      throw new ConflictException(
        'This verification request has already been reviewed',
      );
    }

    const record =
      await this.prisma.identityVerification.findUniqueOrThrow({
        where: { id },
        include: {
          user: {
            select: USER_SELECT,
          },
        },
      });

    return this.toResponse(record);
  }

  // Never return imagePath; only return the protected endpoint URL
  private toResponse<
    T extends { id: number; imagePath: string },
  >(record: T) {
    const { imagePath: _omit, ...rest } = record;

    return {
      ...rest,
      imageUrl: `/verification/${record.id}/image`,
    };
  }
}
