import { Module } from '@nestjs/common';
import { ItemsController } from './items.controller.js';
import { ItemsService } from './items.service.js';
import { PublicItemsController } from './public-items.controller.js';

@Module({
  controllers: [ItemsController,PublicItemsController],
  providers: [ItemsService],
  exports: [ItemsService],
})
export class ItemsModule {}
