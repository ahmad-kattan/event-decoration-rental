import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { Role } from '../generated/prisma/enums.js';
import { buildPaginationMeta } from '../common/utils/pagination.util.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateEventTypeDto } from './dto/create-event-type.dto.js';
import { QueryEventTypeDto } from './dto/query-event-type.dto.js';
import { UpdateEventTypeDto } from './dto/update-event-type.dto.js';

const EVENT_TYPE_SELECT = {
  id: true,
  name: true,
  isActive: true,
} satisfies Prisma.EventTypeSelect;

@Injectable()
export class EventTypesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QueryEventTypeDto, user: AuthUser) {
    const { page, limit, isActive } = query;

    const where: Prisma.EventTypeWhereInput = {
      ...(user.role === Role.CUSTOMER
        ? { isActive: true }
        : isActive !== undefined
          ? { isActive }
          : {}),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.eventType.findMany({
        where,
        select: EVENT_TYPE_SELECT,
        orderBy: { name: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.eventType.count({ where }),
    ]);

    return { data, meta: buildPaginationMeta(total, page, limit) };
  }

  async create(dto: CreateEventTypeDto) {
    await this.assertNameAvailable(dto.name);

    try {
      return await this.prisma.eventType.create({
        data: { name: dto.name },
        select: EVENT_TYPE_SELECT,
      });
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async update(id: number, dto: UpdateEventTypeDto) {
    const existing = await this.prisma.eventType.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!existing) {
      throw new NotFoundException('Event type not found');
    }

    if (dto.name !== undefined) {
      await this.assertNameAvailable(dto.name, id);
    }

    try {
      return await this.prisma.eventType.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        select: EVENT_TYPE_SELECT,
      });
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  private async assertNameAvailable(name: string, excludeId?: number) {
    const existing = await this.prisma.eventType.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('Event type name already exists');
    }
  }

  private handleWriteError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ConflictException('Event type name already exists');
      }
      if (error.code === 'P2025') {
        throw new NotFoundException('Event type not found');
      }
    }
    throw error;
  }
}
