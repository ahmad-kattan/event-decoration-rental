import { Module } from '@nestjs/common';
import { VerificationService } from './verification.service.js';
import { VerificationController } from './verification.controller.js';
import { UploadModule } from '../upload/upload.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';

@Module({
  imports: [PrismaModule, UploadModule],
  //controllers: [VerificationController],
  //providers: [VerificationService],
  //exports: [VerificationService], // خدمة الحجز تستدعي isVerified
})
export class VerificationModule {}
