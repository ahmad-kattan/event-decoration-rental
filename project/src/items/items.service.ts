import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { BookingStatus, Role } from '../generated/prisma/enums.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { buildPaginationMeta } from '../common/utils/pagination.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UploadService } from '../upload/upload.service.js';
import { CreateItemDto } from './dto/create-item.dto.js';
import { ItemSort, QueryItemDto } from './dto/query-item.dto.js';
import { UpdateItemDto } from './dto/update-item.dto.js';
import { peakConcurrentQuantity } from './reserved-peak.util.js';
import { ACTIVE_BOOKING_STATUSES } from '../bookings/availability/availability.service.js';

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

/** Bookings that still hold stock even after their endDate (late returns). */
const HOLDING_STATUSES: BookingStatus[] = [
  BookingStatus.IN_PROGRESS,
  BookingStatus.RETURNED,
];

@Injectable()
export class ItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploadService: UploadService,
  ) {}

 findAll(query: QueryItemDto, user: AuthUser) {
    return this.list(query, user.role);
  }

  findAllPublic(query: QueryItemDto) {
    return this.list(query, Role.CUSTOMER);
  }

  findOne(id: number, user: AuthUser) {
    return this.get(id, user.role);
  }

  findOnePublic(id: number) {
    return this.get(id, Role.CUSTOMER);
  }

  async create(dto: CreateItemDto, user: AuthUser) {
    const deliveryInstallFee = dto.deliveryInstallFee ?? 0;
    const maintenanceQuantity = dto.maintenanceQuantity ?? 0;
    const damagedQuantity = dto.damagedQuantity ?? 0;

    this.assertQuantitiesValid(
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
    const quantitiesChanged =
      dto.totalQuantity !== undefined ||
      dto.maintenanceQuantity !== undefined ||
      dto.damagedQuantity !== undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      // Same row lock that booking creation uses, so the two cannot race
      const locked = await tx.$queryRaw<{ id: number }[]>`
        SELECT id FROM "Item" WHERE id = ${id} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new NotFoundException('Item not found');
      }

      const item = await tx.item.findUniqueOrThrow({
        where: { id },
        select: ITEM_SELECT,
      });

      if (quantitiesChanged) {
        const totalQuantity = dto.totalQuantity ?? item.totalQuantity;
        const maintenanceQuantity =
          dto.maintenanceQuantity ?? item.maintenanceQuantity;
        const damagedQuantity = dto.damagedQuantity ?? item.damagedQuantity;

        this.assertQuantitiesValid(
          totalQuantity,
          maintenanceQuantity,
          damagedQuantity,
        );

        const currentUsable =
          item.totalQuantity - item.maintenanceQuantity - item.damagedQuantity;
        const newUsable = totalQuantity - maintenanceQuantity - damagedQuantity;

        // Only a decrease can break existing reservations
        if (newUsable < currentUsable) {
          await this.assertNotBelowReserved(tx, id, newUsable);
        }
      }

      return tx.item.update({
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
            ? {
                deliveryInstallFee: new Prisma.Decimal(dto.deliveryInstallFee),
              }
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

  /** Most units of this item reserved at the same time by bookings that still hold stock. */
  async getMaxReservedQuantity(
    itemId: number,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<number> {
    const now = new Date();
    const today = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );

    const bookings = await db.booking.findMany({
      where: {
        status: { in: ACTIVE_BOOKING_STATUSES },
        items: { some: { itemId } },
        OR: [{ endDate: { gte: today } }, { status: { in: HOLDING_STATUSES } }],
      },
      select: {
        status: true,
        startDate: true,
        endDate: true,
        items: { where: { itemId }, select: { quantity: true } },
      },
    });

    return peakConcurrentQuantity(
      bookings.map((b) => ({
        start: b.startDate,
        // A late booking still holds the stock today
        end:
          HOLDING_STATUSES.includes(b.status) && b.endDate < today
            ? today
            : b.endDate,
        quantity: b.items.reduce((sum, i) => sum + i.quantity, 0),
      })),
    );
  }

  private assertQuantitiesValid(
    total: number,
    maintenance: number,
    damaged: number,
  ) {
    if (maintenance + damaged > total) {
      throw new BadRequestException(
        'maintenanceQuantity + damagedQuantity cannot exceed totalQuantity',
      );
    }
  }

  private async assertNotBelowReserved(
    tx: Prisma.TransactionClient,
    itemId: number,
    newUsable: number,
  ) {
    const peak = await this.getMaxReservedQuantity(itemId, tx);
    if (newUsable < peak) {
      throw new BadRequestException(
        `Usable quantity (total - maintenance - damaged) cannot be lower than ${peak}, the most units reserved at the same time by active bookings`,
      );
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

  /** Ranks by number of distinct bookings; never-booked items come last. */
  private async findMostRequested(
    where: Prisma.ItemWhereInput,
    page: number,
    limit: number,
  ): Promise<[ItemRow[], number]> {
    const [matching, ranking] = await Promise.all([
      this.prisma.item.findMany({ where, select: { id: true } }),
      // DISTINCT: the same item can appear twice in a booking (alone + inside a package)
      this.prisma.$queryRaw<{ itemId: number; bookings: number }[]>`
        SELECT bi."itemId", COUNT(DISTINCT bi."bookingId")::int AS "bookings"
        FROM "BookingItem" bi
        JOIN "Booking" b ON b."id" = bi."bookingId"
        WHERE b."status" NOT IN ('REJECTED', 'CANCELLED')
        GROUP BY bi."itemId"
      `,
    ]);

    const counts = new Map(ranking.map((r) => [r.itemId, r.bookings]));
    const pageIds = matching
      .map((item) => item.id)
      .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || b - a)
      .slice((page - 1) * limit, page * limit);

    const rows = await this.prisma.item.findMany({
      where: { id: { in: pageIds } },
      select: ITEM_SELECT,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));

    return [pageIds.flatMap((id) => byId.get(id) ?? []), matching.length];
  }

   private async list(query: QueryItemDto, role: Role) {
    const { page, limit, search, isActive, sort } = query;

    const where: Prisma.ItemWhereInput = {
      ...(role === Role.CUSTOMER
        ? { isActive: true }
        : isActive !== undefined
          ? { isActive }
          : {}),
      ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
    };

    const [items, total] =
      sort === ItemSort.MOST_REQUESTED
        ? await this.findMostRequested(where, page, limit)
        : await this.prisma.$transaction([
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
      data: items.map((item) => this.toResponse(item, role)),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  private async get(id: number, role: Role) {
    const item = await this.prisma.item.findUnique({
      where: { id },
      select: ITEM_SELECT,
    });

    if (!item || (!item.isActive && role === Role.CUSTOMER)) {
      throw new NotFoundException('Item not found');
    }

    return this.toResponse(item, role);
  }
}
