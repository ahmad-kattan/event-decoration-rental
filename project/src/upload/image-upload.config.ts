import { BadRequestException } from '@nestjs/common';
import type { Request } from 'express';
import { memoryStorage } from 'multer';

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export function createImageMulterOptions() {
  const maxMb = Number(process.env.MAX_IMAGE_SIZE_MB ?? 5);
  const fileSize =
    (Number.isFinite(maxMb) && maxMb > 0 ? maxMb : 5) * 1024 * 1024;

  return {
    storage: memoryStorage(),
    limits: {
      fileSize,
      files: 1,
    },
    fileFilter: (
      _req: Request,
      file: Express.Multer.File,
      callback: (error: Error | null, acceptFile: boolean) => void,
    ) => {
      if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
        return callback(
          new BadRequestException('Only JPEG, PNG and WEBP images are allowed'),
          false,
        );
      }
      callback(null, true);
    },
  };
}

export const imageMulterOptions = createImageMulterOptions();
export const identityImagesMulterOptions = {
  ...imageMulterOptions,
  limits: { ...imageMulterOptions.limits, files: 2 },
};
