import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ServeStaticModule } from '@nestjs/serve-static';
import { resolve } from 'node:path';
import { UploadService } from './upload.service.js';

@Global()
@Module({
  imports: [
    ServeStaticModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const uploadsDir = resolve(
          configService.get<string>('UPLOADS_DIR') ?? './uploads',
        );
        return [
          {
            rootPath: resolve(uploadsDir, 'public'),
            serveRoot: '/files',
          },
        ];
      },
    }),
  ],
  providers: [UploadService],
  exports: [UploadService],
})
export class UploadModule {}
