import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Prisma } from '../generated/prisma/client.js';
import { Role } from '../generated/prisma/enums.js';
import { buildPaginationMeta } from '../common/utils/pagination.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthUser } from '../common/type/auth-user.type.js';
import { CreateEmployeeDto } from './dto/create-employee.dto.js';
import { ListUsersQueryDto } from './dto/list-users-query.dto.js';
import { UpdateMeDto } from './dto/update-me.dto.js';

const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async createEmployee(dto: CreateEmployeeDto) {
    const email = dto.email.trim().toLowerCase();
    const phone = dto.phone?.trim() || undefined;

    const existingEmail = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existingEmail) {
      throw new ConflictException('Email already exists');
    }

    if (phone) {
      const existingPhone = await this.prisma.user.findUnique({
        where: { phone },
      });
      if (existingPhone) {
        throw new ConflictException('Phone already exists');
      }
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);

    try {
      return await this.prisma.user.create({
        data: {
          name: dto.name.trim(),
          email,
          phone,
          passwordHash,
          role: Role.EMPLOYEE,
        },
        select: USER_SELECT,
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException('Email or phone already exists');
      }
      throw e;
    }
  }

  async findAll(query: ListUsersQueryDto) {
    const { page, limit, search, sortBy, sortOrder, role, isActive } = query;

    const where: Prisma.UserWhereInput = {
      ...(role ? { role } : {}),
      ...(isActive !== undefined ? { isActive } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: USER_SELECT,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ [sortBy]: sortOrder }, { id: 'desc' }],
      }),
      this.prisma.user.count({ where }),
    ]);

    return { data, meta: buildPaginationMeta(total, page, limit) };
  }

  async findOne(id: number, current: AuthUser) {
    if (current.role !== Role.ADMIN && current.userId !== id) {
      throw new ForbiddenException('You can only view your own account');
    }

    const user = await this.prisma.user.findUnique({
      where: { id },
      select: USER_SELECT,
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async updateMe(userId: number, dto: UpdateMeDto) {
    if (dto.name === undefined && dto.phone === undefined) {
      throw new BadRequestException('Provide name and/or phone to update');
    }

    if (dto.phone !== undefined) {
      const existingPhone = await this.prisma.user.findFirst({
        where: {
          phone: dto.phone,
          id: { not: userId },
        },
      });
      if (existingPhone) {
        throw new ConflictException('Phone already exists');
      }
    }

    try {
      return await this.prisma.user.update({
        where: { id: userId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        },
        select: USER_SELECT,
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException('Phone already exists');
      }
      throw e;
    }
  }

  async deactivate(id: number, adminId: number) {
    if (id === adminId) {
      throw new BadRequestException('You cannot deactivate yourself');
    }

    const target = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, role: true, isActive: true },
    });

    if (!target) {
      throw new NotFoundException('User not found');
    }

    if (target.role === Role.ADMIN) {
      throw new ForbiddenException('Admin accounts cannot be deactivated');
    }

    if (!target.isActive) {
      return this.prisma.user.findUniqueOrThrow({
        where: { id },
        select: USER_SELECT,
      });
    }

    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { isActive: false },
      });

      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now },
      });

      return tx.user.findUniqueOrThrow({
        where: { id },
        select: USER_SELECT,
      });
    });
  }

  async activate(id: number) {
    const target = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!target) {
      throw new NotFoundException('User not found');
    }

    return this.prisma.user.update({
      where: { id },
      data: { isActive: true },
      select: USER_SELECT,
    });
  }
}
