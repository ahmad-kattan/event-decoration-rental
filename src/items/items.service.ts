import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { Role } from '../generated/prisma/enums.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { buildPaginationMeta } from '../common/utils/pagination.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UploadService } from '../upload/upload.service.js';
import { CreateItemDto } from './dto/create-item.dto.js';
import { QueryItemDto } from './dto/query-item.dto.js';
import { UpdateItemDto } from './dto/update-item.dto.js';

const ITEM_SELECT = {
  id: true,
  name: true,
  description: true,
  installationInstructions: true,
  dailyPrice: true,
  replacementValue: true,
  deliveryInstallFee: true,
  totalQuantity: true,
  maintenanceQuantity: true,
  damagedQuantity: true,
  isActive: true,
  imagePath: true,
} satisfies Prisma.ItemSelect;

type ItemRow = Prisma.ItemGetPayload<{ select: typeof ITEM_SELECT }>;

@Injectable()
export class ItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploadService: UploadService,
  ) {}

  async findAll(query: QueryItemDto, user: AuthUser) {
    const { page, limit, search, isActive } = query;

    const where: Prisma.ItemWhereInput = {
      ...(user.role === Role.CUSTOMER
        ? { isActive: true }
        : isActive !== undefined
          ? { isActive }
          : {}),
      ...(search
        ? { name: { contains: search, mode: 'insensitive' } }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.item.findMany({
        where,
        select: ITEM_SELECT,
        orderBy: { id: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.item.count({ where }),
    ]);

    return {
      data: items.map((item) => this.toResponse(item, user.role)),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  async findOne(id: number, user: AuthUser) {
    const item = await this.prisma.item.findUnique({
      where: { id },
      select: ITEM_SELECT,
    });

    if (!item) {
      throw new NotFoundException('Item not found');
    }

    if (!item.isActive && user.role === Role.CUSTOMER) {
      throw new NotFoundException('Item not found');
    }

    return this.toResponse(item, user.role);
  }

  async create(dto: CreateItemDto, user: AuthUser) {
    const deliveryInstallFee = dto.deliveryInstallFee ?? 0;
    const maintenanceQuantity = dto.maintenanceQuantity ?? 0;
    const damagedQuantity = dto.damagedQuantity ?? 0;

    await this.assertQuantitiesValid(
      dto.totalQuantity,
      maintenanceQuantity,
      damagedQuantity,
    );

    const item = await this.prisma.item.create({
      data: {
        name: dto.name,
        description: dto.description,
        installationInstructions: dto.installationInstructions,
        dailyPrice: new Prisma.Decimal(dto.dailyPrice),
        replacementValue: new Prisma.Decimal(dto.replacementValue),
        deliveryInstallFee: new Prisma.Decimal(deliveryInstallFee),
        totalQuantity: dto.totalQuantity,
        maintenanceQuantity,
        damagedQuantity,
        imagePath: null,
      },
      select: ITEM_SELECT,
    });

    return this.toResponse(item, user.role);
  }

  async update(id: number, dto: UpdateItemDto, user: AuthUser) {
    const item = await this.prisma.item.findUnique({
      where: { id },
      select: ITEM_SELECT,
    });

    if (!item) {
      throw new NotFoundException('Item not found');
    }

    const totalQuantity = dto.totalQuantity ?? item.totalQuantity;
    const maintenanceQuantity =
      dto.maintenanceQuantity ?? item.maintenanceQuantity;
    const damagedQuantity = dto.damagedQuantity ?? item.damagedQuantity;

    await this.assertQuantitiesValid(
      totalQuantity,
      maintenanceQuantity,
      damagedQuantity,
      id,
    );

    const updated = await this.prisma.item.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        ...(dto.installationInstructions !== undefined
          ? { installationInstructions: dto.installationInstructions }
          : {}),
        ...(dto.dailyPrice !== undefined
          ? { dailyPrice: new Prisma.Decimal(dto.dailyPrice) }
          : {}),
        ...(dto.replacementValue !== undefined
          ? { replacementValue: new Prisma.Decimal(dto.replacementValue) }
          : {}),
        ...(dto.deliveryInstallFee !== undefined
          ? { deliveryInstallFee: new Prisma.Decimal(dto.deliveryInstallFee) }
          : {}),
        ...(dto.totalQuantity !== undefined
          ? { totalQuantity: dto.totalQuantity }
          : {}),
        ...(dto.maintenanceQuantity !== undefined
          ? { maintenanceQuantity: dto.maintenanceQuantity }
          : {}),
        ...(dto.damagedQuantity !== undefined
          ? { damagedQuantity: dto.damagedQuantity }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      select: ITEM_SELECT,
    });

    return this.toResponse(updated, user.role);
  }

  async replaceItemImage(
    id: number,
    file: Express.Multer.File,
    user: AuthUser,
  ) {
    const item = await this.prisma.item.findUnique({
      where: { id },
      select: ITEM_SELECT,
    });

    if (!item) {
      throw new NotFoundException('Item not found');
    }

    await this.uploadService.replacePublicImage({
      file,
      subdir: 'items',
      currentPath: item.imagePath,
      persist: async (newPath) => {
        await this.prisma.item.update({
          where: { id },
          data: { imagePath: newPath },
        });
      },
    });

    const updated = await this.prisma.item.findUniqueOrThrow({
      where: { id },
      select: ITEM_SELECT,
    });

    return this.toResponse(updated, user.role);
  }

  async removeItemImage(id: number, user: AuthUser) {
    const item = await this.prisma.item.findUnique({
      where: { id },
      select: ITEM_SELECT,
    });

    if (!item) {
      throw new NotFoundException('Item not found');
    }

    if (!item.imagePath) {
      throw new NotFoundException('Image not found');
    }

    const oldPath = item.imagePath;

    const updated = await this.prisma.item.update({
      where: { id },
      data: { imagePath: null },
      select: ITEM_SELECT,
    });

    await this.uploadService.delete(oldPath, 'public');

    return this.toResponse(updated, user.role);
  }

  async getMaxReservedQuantity(_itemId: number): Promise<number> {
    // TODO: ربطها بخطوة الحجز (مجموع الكميات المحجوزة النشطة على هالـ item)
    return 0;
  }

  private async assertQuantitiesValid(
    total: number,
    maintenance: number,
    damaged: number,
    itemId?: number,
  ) {
    if (maintenance + damaged > total) {
      throw new BadRequestException(
        'maintenanceQuantity + damagedQuantity cannot exceed totalQuantity',
      );
    }

    if (itemId !== undefined) {
      const maxReserved = await this.getMaxReservedQuantity(itemId);
      if (total < maxReserved) {
        throw new BadRequestException(
          `totalQuantity cannot be less than reserved quantity (${maxReserved})`,
        );
      }
    }
  }

  private toResponse(item: ItemRow, role: Role) {
    // Project convention: money amounts are always returned as strings (Prisma.Decimal).
    const imageUrl = this.uploadService.getPublicUrl(item.imagePath);

    if (role === Role.CUSTOMER) {
      return {
        id: item.id,
        name: item.name,
        description: item.description,
        dailyPrice: item.dailyPrice.toString(),
        deliveryInstallFee: item.deliveryInstallFee.toString(),
        installationInstructions: item.installationInstructions,
        imageUrl,
      };
    }

    return {
      id: item.id,
      name: item.name,
      description: item.description,
      installationInstructions: item.installationInstructions,
      dailyPrice: item.dailyPrice.toString(),
      replacementValue: item.replacementValue.toString(),
      deliveryInstallFee: item.deliveryInstallFee.toString(),
      totalQuantity: item.totalQuantity,
      maintenanceQuantity: item.maintenanceQuantity,
      damagedQuantity: item.damagedQuantity,
      isActive: item.isActive,
      imageUrl,
    };
  }
}
