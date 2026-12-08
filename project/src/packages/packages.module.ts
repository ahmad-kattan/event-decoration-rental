import { Module } from '@nestjs/common';
import { PackagesController } from './packages.controller.js';
import { PackagesService } from './packages.service.js';
import { PublicPackagesController } from './public-packages.controller.js';

@Module({
  controllers: [PackagesController,PublicPackagesController],
  providers: [PackagesService],
  exports: [PackagesService],
})
export class PackagesModule {}
