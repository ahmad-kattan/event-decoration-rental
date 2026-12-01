import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { fileTypeFromBuffer } from 'file-type';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, normalize, relative, resolve } from 'node:path';

const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export type UploadVisibility = 'public' | 'private';

@Injectable()
export class UploadService implements OnModuleInit {
  private readonly logger = new Logger(UploadService.name);
  private readonly uploadsDir: string;
  private readonly baseUrl: string;
  private readonly maxBytes: number;

  constructor(private readonly configService: ConfigService) {
    this.uploadsDir = resolve(
      this.configService.get<string>('UPLOADS_DIR') ?? './uploads',
    );
    this.baseUrl = (
      this.configService.get<string>('BASE_URL') ?? 'http://localhost:3000'
    ).replace(/\/$/, '');
    const maxMb = Number(
      this.configService.get<string>('MAX_IMAGE_SIZE_MB') ?? 5,
    );
    this.maxBytes =
      (Number.isFinite(maxMb) && maxMb > 0 ? maxMb : 5) * 1024 * 1024;
  }

  async onModuleInit() {
    await mkdir(resolve(this.uploadsDir, 'public'), { recursive: true });
    await mkdir(resolve(this.uploadsDir, 'private'), { recursive: true });
  }

  async save(
    file: Express.Multer.File,
    visibility: UploadVisibility,
    subdir: string,
  ): Promise<string> {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Empty file is not allowed');
    }

    if (file.buffer.length > this.maxBytes) {
      throw new BadRequestException(
        `Image exceeds maximum size of ${this.maxBytes / (1024 * 1024)} MB`,
      );
    }

    const detected = await fileTypeFromBuffer(file.buffer);
    const extension = detected
      ? ALLOWED_IMAGE_TYPES[detected.mime]
      : undefined;

    if (!detected || !extension) {
      throw new BadRequestException(
        'Only JPEG, PNG and WEBP images are allowed',
      );
    }

    const safeSubdir = this.normalizeSubdir(subdir);
    const filename = `${randomUUID()}.${extension}`;
    const targetDir = resolve(this.uploadsDir, visibility, safeSubdir);

    await mkdir(targetDir, { recursive: true });
    await writeFile(resolve(targetDir, filename), file.buffer, { flag: 'wx' });

    return safeSubdir ? `${safeSubdir}/${filename}` : filename;
  }

  async delete(
    relativePath: string | null | undefined,
    visibility: UploadVisibility,
  ): Promise<void> {
    if (!relativePath?.trim()) return;

    const trimmed = relativePath.trim();
    if (
      trimmed.includes('..') ||
      trimmed.startsWith('/') ||
      trimmed.startsWith('\\') ||
      isAbsolute(trimmed)
    ) {
      this.logger.warn(`Rejected unsafe delete path: ${trimmed}`);
      return;
    }

    const root = resolve(this.uploadsDir, visibility);
    const target = resolve(root, trimmed);
    const rel = relative(root, target);

    if (rel.startsWith('..') || isAbsolute(rel)) {
      this.logger.warn(`Rejected path outside ${visibility}: ${trimmed}`);
      return;
    }

    try {
      await unlink(target);
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        (error as NodeJS.ErrnoException).code === 'ENOENT'
      ) {
        return;
      }
      this.logger.warn(
        `Failed to delete file ${trimmed}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  getPublicUrl(relativePath: string | null | undefined): string | null {
    if (!relativePath?.trim()) return null;
    const cleaned = relativePath.trim().replace(/^\/+/, '');
    return `${this.baseUrl}/files/${cleaned}`;
  }

  /**
   * Save a new public image, persist the path via caller, then delete the old file.
   * Caller must load/validate the parent record before calling.
   * On DB persist failure, the newly saved file is deleted (orphan cleanup).
   */
  async replacePublicImage(params: {
    file: Express.Multer.File;
    subdir: string;
    currentPath: string | null;
    persist: (newRelativePath: string) => Promise<void>;
  }): Promise<string> {
    const { file, subdir, currentPath, persist } = params;

    const newPath = await this.save(file, 'public', subdir);

    try {
      await persist(newPath);
    } catch (error) {
      await this.delete(newPath, 'public');
      throw error;
    }

    if (currentPath) {
      await this.delete(currentPath, 'public');
    }

    return newPath;
  }

  private normalizeSubdir(subdir: string): string {
    const cleaned = normalize(subdir)
      .replace(/\\/g, '/')
      .replace(/^(\.\/)+/, '')
      .replace(/^\/+|\/+$/g, '');

    if (
      !cleaned ||
      cleaned === '.' ||
      cleaned.includes('..') ||
      cleaned.split('/').some((part) => !part || part === '.')
    ) {
      throw new BadRequestException('Invalid upload subdirectory');
    }

    return cleaned;
  }

  resolvePath(relativePath: string, visibility: 'public' | 'private'): string {
  if (relativePath.includes('..') || isAbsolute(relativePath)) {
    throw new BadRequestException('مسار غير صالح');
  }
  return join(this.uploadsDir, visibility, relativePath); // uploadsDir = جذر الرفع عندك
}
}
