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
import { CreatePackageDto } from './dto/create-package.dto.js';
import type { PackageItemDto } from './dto/package-item.dto.js';
import { QueryPackageDto } from './dto/query-package.dto.js';
import { UpdatePackageDto } from './dto/update-package.dto.js';

const PACKAGE_INCLUDE = {
  items: {
    select: {
      itemId: true,
      quantity: true,
      item: {
        select: {
          id: true,
          name: true,
          isActive: true,
          totalQuantity: true,
          maintenanceQuantity: true,
          damagedQuantity: true,
          replacementValue: true,
          dailyPrice: true,
        },
      },
    },
  },
} satisfies Prisma.PackageInclude;

type PackageRow = Prisma.PackageGetPayload<{ include: typeof PACKAGE_INCLUDE }>;

@Injectable()
export class PackagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploadService: UploadService,
  ) {}

  findAll(query: QueryPackageDto, user: AuthUser) {
    return this.list(query, user.role);
  }

  findAllPublic(query: QueryPackageDto) {
    return this.list(query, Role.CUSTOMER);
  }

  findOne(id: number, user: AuthUser) {
    return this.get(id, user.role);
  }

  findOnePublic(id: number) {
    return this.get(id, Role.CUSTOMER);
  }
  async create(dto: CreatePackageDto, user: AuthUser) {
    await this.validatePackageItems(dto.items);

    const createdId = await this.prisma.$transaction(async (tx) => {
      const created = await tx.package.create({
        data: {
          name: dto.name,
          description: dto.description,
          installationInstructions: dto.installationInstructions,
          dailyPrice: new Prisma.Decimal(dto.dailyPrice),
          imagePath: null,
        },
        select: { id: true },
      });

      await tx.packageItem.createMany({
        data: dto.items.map((row) => ({
          packageId: created.id,
          itemId: row.itemId,
          quantity: row.quantity,
        })),
      });

      return created.id;
    });

    const pkg = await this.prisma.package.findUniqueOrThrow({
      where: { id: createdId },
      include: PACKAGE_INCLUDE,
    });

    return this.toResponse(pkg, user.role);
  }

  async update(id: number, dto: UpdatePackageDto, user: AuthUser) {
    const existing = await this.prisma.package.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!existing) {
      throw new NotFoundException('Package not found');
    }

    if (dto.items !== undefined) {
      await this.validatePackageItems(dto.items);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.package.update({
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
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });

      if (dto.items !== undefined) {
        await tx.packageItem.deleteMany({ where: { packageId: id } });
        await tx.packageItem.createMany({
          data: dto.items.map((row) => ({
            packageId: id,
            itemId: row.itemId,
            quantity: row.quantity,
          })),
        });
      }
    });

    const pkg = await this.prisma.package.findUniqueOrThrow({
      where: { id },
      include: PACKAGE_INCLUDE,
    });

    return this.toResponse(pkg, user.role);
  }

  async replacePackageImage(
    id: number,
    file: Express.Multer.File,
    user: AuthUser,
  ) {
    const pkg = await this.prisma.package.findUnique({
      where: { id },
      include: PACKAGE_INCLUDE,
    });

    if (!pkg) {
      throw new NotFoundException('Package not found');
    }

    await this.uploadService.replacePublicImage({
      file,
      subdir: 'packages',
      currentPath: pkg.imagePath,
      persist: async (newPath) => {
        await this.prisma.package.update({
          where: { id },
          data: { imagePath: newPath },
        });
      },
    });

    const updated = await this.prisma.package.findUniqueOrThrow({
      where: { id },
      include: PACKAGE_INCLUDE,
    });

    return this.toResponse(updated, user.role);
  }

  async removePackageImage(id: number, user: AuthUser) {
    const pkg = await this.prisma.package.findUnique({
      where: { id },
      include: PACKAGE_INCLUDE,
    });

    if (!pkg) {
      throw new NotFoundException('Package not found');
    }

    if (!pkg.imagePath) {
      throw new NotFoundException('Image not found');
    }

    const oldPath = pkg.imagePath;

    await this.prisma.package.update({
      where: { id },
      data: { imagePath: null },
    });

    await this.uploadService.delete(oldPath, 'public');

    const updated = await this.prisma.package.findUniqueOrThrow({
      where: { id },
      include: PACKAGE_INCLUDE,
    });

    return this.toResponse(updated, user.role);
  }

  private async validatePackageItems(items: PackageItemDto[]) {
    const ids = items.map((i) => i.itemId);
    const uniqueIds = [...new Set(ids)];

    if (uniqueIds.length !== ids.length) {
      throw new BadRequestException('Duplicate itemId in package items');
    }

    const found = await this.prisma.item.findMany({
      where: { id: { in: uniqueIds } },
      select: {
        id: true,
        name: true,
        isActive: true,
        totalQuantity: true,
      },
    });

    if (found.length !== uniqueIds.length) {
      throw new BadRequestException('One or more items do not exist');
    }

    const byId = new Map(found.map((item) => [item.id, item]));

    for (const row of items) {
      const item = byId.get(row.itemId)!;

      if (!item.isActive) {
        throw new BadRequestException(
          `Item "${item.name}" is inactive and cannot be added to a package`,
        );
      }

      if (row.quantity > item.totalQuantity) {
        throw new BadRequestException(
          `Quantity for item "${item.name}" exceeds totalQuantity (${item.totalQuantity})`,
        );
      }
    }
  }

  private toResponse(pkg: PackageRow, role: Role) {
    // Project convention: money amounts are always returned as strings (Prisma.Decimal).
    const imageUrl = this.uploadService.getPublicUrl(pkg.imagePath);

    const items = pkg.items.map((row) => {
      if (role === Role.CUSTOMER) {
        return {
          itemId: row.itemId,
          name: row.item.name,
          quantity: row.quantity,
        };
      }

      return {
        itemId: row.itemId,
        name: row.item.name,
        quantity: row.quantity,
        isActive: row.item.isActive,
        totalQuantity: row.item.totalQuantity,
        maintenanceQuantity: row.item.maintenanceQuantity,
        damagedQuantity: row.item.damagedQuantity,
        replacementValue: row.item.replacementValue.toString(),
        dailyPrice: row.item.dailyPrice.toString(),
      };
    });

    if (role === Role.CUSTOMER) {
      return {
        id: pkg.id,
        name: pkg.name,
        description: pkg.description,
        installationInstructions: pkg.installationInstructions,
        dailyPrice: pkg.dailyPrice.toString(),
        imageUrl,
        items,
      };
    }

    return {
      id: pkg.id,
      name: pkg.name,
      description: pkg.description,
      installationInstructions: pkg.installationInstructions,
      dailyPrice: pkg.dailyPrice.toString(),
      isActive: pkg.isActive,
      imageUrl,
      items,
    };
  }

  private async list(query: QueryPackageDto, role: Role) {
    const { page, limit, search, isActive } = query;

    const where: Prisma.PackageWhereInput = {
      ...(role === Role.CUSTOMER
        ? { isActive: true }
        : isActive !== undefined
          ? { isActive }
          : {}),
      ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.package.findMany({
        where,
        include: PACKAGE_INCLUDE,
        orderBy: { id: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.package.count({ where }),
    ]);

    return {
      data: rows.map((pkg) => this.toResponse(pkg, role)),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  private async get(id: number, role: Role) {
    const pkg = await this.prisma.package.findUnique({
      where: { id },
      include: PACKAGE_INCLUDE,
    });

    if (!pkg || (!pkg.isActive && role === Role.CUSTOMER)) {
      throw new NotFoundException('Package not found');
    }

    return this.toResponse(pkg, role);
  }
}
