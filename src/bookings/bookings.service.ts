import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../generated/prisma/client.js';
import { BookingStatus, Role } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WalletService } from '../wallet/wallet.service.js';
import { VerificationService } from '../verification/verification.service.js'; // adjust path
import type { AuthUser } from '../common/type/auth-user.type.js';
import { assertValidRange, parseDateOnly } from './booking-dates.util.js';
import { AvailabilityService } from './availability/availability.service.js';
import { PricingService } from './pricing/pricing.service.js';
import { CreateBookingDto } from './dto/create-booking.dto.js';
import { buildPaginationMeta } from '../common/utils/pagination.util.js';
import { ListBookingsQueryDto } from './dto/list-bookings-query.dto.js';

const BOOKING_INCLUDE = {
  customer: { select: { id: true, name: true } },
  eventType: { select: { id: true, name: true } },
  items: {
    where: { bookingPackageId: null },
    orderBy: { id: 'asc' },
    include: { item: { select: { id: true, name: true } } },
  },
  packages: {
    orderBy: { id: 'asc' },
    include: {
      package: { select: { id: true, name: true } },
      items: {
        orderBy: { id: 'asc' },
        include: { item: { select: { id: true, name: true } } },
      },
    },
  },
  inspections: {
    orderBy: { id: 'asc' },
    include: { item: { select: { id: true, name: true } } },
  },
} satisfies Prisma.BookingInclude;

const LIST_SELECT = {
  id: true,
  status: true,
  startDate: true,
  endDate: true,
  fulfillment: true,
  rentalTotal: true,
  serviceTotal: true,
  insuranceAmount: true,
  rejectReason: true,
  createdAt: true,
  customer: { select: { id: true, name: true } },
  eventType: { select: { id: true, name: true } },
} satisfies Prisma.BookingSelect;

type BookingWithRelations = Prisma.BookingGetPayload<{
  include: typeof BOOKING_INCLUDE;
}>;

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
    private readonly availability: AvailabilityService,
    private readonly wallet: WalletService,
    private readonly verification: VerificationService,
    private readonly config: ConfigService,
  ) {}

  async create(dto: CreateBookingDto, user: AuthUser) {
    const start = parseDateOnly(dto.startDate);
    const end = parseDateOnly(dto.endDate);
    assertValidRange(start, end);

    const requestedItems = dto.items ?? [];
    const packageIds = dto.packageIds ?? [];
    if (requestedItems.length === 0 && packageIds.length === 0) {
      throw new BadRequestException('Select at least one item or package');
    }

    // Cheap checks before opening the transaction
    const eventType = await this.prisma.eventType.findUnique({
      where: { id: dto.eventTypeId },
      select: { isActive: true },
    });
    if (!eventType || !eventType.isActive) {
      throw new NotFoundException('Event type not found or inactive');
    }

    const verified = await this.verification.isVerified(user.userId);
    if (!verified) {
      throw new ForbiddenException(
        'Identity verification is required before booking',
      );
    }

    const insurancePercent = this.getInsurancePercent();

    const bookingId = await this.prisma.$transaction(
      async (tx) => {
        // 1) Packages (contents only; prices of items are read after the lock)
        const packages = await tx.package.findMany({
          where: { id: { in: packageIds }, isActive: true },
          select: {
            id: true,
            name: true,
            dailyPrice: true,
            items: { select: { itemId: true, quantity: true } },
          },
        });
        const foundPackageIds = new Set(packages.map((p) => p.id));
        const missingPackages = packageIds.filter(
          (id) => !foundPackageIds.has(id),
        );
        if (missingPackages.length > 0) {
          throw new BadRequestException(
            `Packages not found or inactive: ${missingPackages.join(', ')}`,
          );
        }

        // 2) Required quantity per item = individual + package contents
        const required = new Map<number, number>();
        const addRequired = (id: number, qty: number) =>
          required.set(id, (required.get(id) ?? 0) + qty);
        for (const i of requestedItems) addRequired(i.itemId, i.quantity);
        for (const p of packages) {
          for (const pi of p.items) addRequired(pi.itemId, pi.quantity);
        }

        const itemIds = [...required.keys()].sort((a, b) => a - b);
        if (itemIds.length === 0) {
          throw new BadRequestException('Selected packages are empty');
        }

        // 3) Lock Item rows, ordered by id to avoid deadlocks
        await tx.$queryRaw`
          SELECT id FROM "Item"
          WHERE id IN (${Prisma.join(itemIds)})
          ORDER BY id
          FOR UPDATE
        `;

        // 4) Read items AFTER the lock
        const items = await tx.item.findMany({
          where: { id: { in: itemIds } },
          select: {
            id: true,
            name: true,
            dailyPrice: true,
            deliveryInstallFee: true,
            isActive: true,
          },
        });
        const itemById = new Map(items.map((i) => [i.id, i]));
        const unavailable = itemIds.filter((id) => !itemById.get(id)?.isActive);
        if (unavailable.length > 0) {
          throw new BadRequestException(
            `Items not found or inactive: ${unavailable.join(', ')}`,
          );
        }

        // 5) Re-check availability inside the same transaction
        const availability = await this.availability.getAvailability(
          itemIds,
          start,
          end,
          tx,
        );
        const shortages: {
          itemId: number;
          name: string;
          required: number;
          available: number;
        }[] = [];
        for (const [itemId, qty] of required) {
          const available = availability.get(itemId)?.available ?? 0;
          if (qty > available) {
            shortages.push({
              itemId,
              name: itemById.get(itemId)!.name,
              required: qty,
              available,
            });
          }
        }
        if (shortages.length > 0) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            message: 'Not enough stock for the selected period',
            shortages,
          });
        }

        // 6) Pricing (same function as the quote)
        const quote = this.pricing.calcQuote({
          start,
          end,
          insurancePercent,
          fulfillment: dto.fulfillment,
          items: requestedItems.map((i) => {
            const item = itemById.get(i.itemId)!;
            return {
              quantity: i.quantity,
              dailyPrice: item.dailyPrice,
              deliveryInstallFee: item.deliveryInstallFee,
            };
          }),
          packages: packages.map((p) => ({
            dailyPrice: p.dailyPrice,
            items: p.items.map((pi) => ({
              quantity: pi.quantity,
              deliveryInstallFee: itemById.get(pi.itemId)!.deliveryInstallFee,
            })),
          })),
        });

        // 7) Booking
        const booking = await tx.booking.create({
          data: {
            customerId: user.userId,
            eventTypeId: dto.eventTypeId,
            status: BookingStatus.PENDING,
            startDate: start,
            endDate: end,
            address: dto.address,
            fulfillment: dto.fulfillment,
            rentalTotal: quote.rentalTotal,
            serviceTotal: quote.serviceTotal,
            insurancePercent: quote.insurancePercent,
            insuranceAmount: quote.insuranceAmount,
          },
          select: { id: true },
        });

        // 8) Booking lines: individual items + decomposed package items
        const itemRows: Prisma.BookingItemCreateManyInput[] =
          requestedItems.map((i) => ({
            bookingId: booking.id,
            itemId: i.itemId,
            bookingPackageId: null,
            quantity: i.quantity,
            priceSnapshot: itemById.get(i.itemId)!.dailyPrice,
          }));

        for (const p of packages) {
          const bookingPackage = await tx.bookingPackage.create({
            data: {
              bookingId: booking.id,
              packageId: p.id,
              priceSnapshot: p.dailyPrice,
            },
            select: { id: true },
          });
          for (const pi of p.items) {
            itemRows.push({
              bookingId: booking.id,
              itemId: pi.itemId,
              bookingPackageId: bookingPackage.id,
              quantity: pi.quantity,
              priceSnapshot: new Prisma.Decimal(0),
            });
          }
        }
        await tx.bookingItem.createMany({ data: itemRows });

        // 9) Hold rental + service + insurance (throws if balance is not enough)
        await this.wallet.hold(tx, user.userId, quote.total, booking.id);

        return booking.id;
      },
      { timeout: 10000 },
    );

    const created = await this.prisma.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: BOOKING_INCLUDE,
    });
    return this.toResponse(created);
  }

  listMine(user: AuthUser, query: ListBookingsQueryDto) {
    return this.list({ customerId: user.userId }, query);
  }

  listAll(query: ListBookingsQueryDto) {
    return this.list({}, query);
  }

  async findOne(id: number, user: AuthUser) {
    const booking = await this.prisma.booking.findFirst({
      where: {
        id,
        ...(user.role === Role.CUSTOMER ? { customerId: user.userId } : {}),
      },
      include: BOOKING_INCLUDE,
    });
    if (!booking) throw new NotFoundException('Booking not found');
    return this.toResponse(booking);
  }

  private async list(
    base: Prisma.BookingWhereInput,
    query: ListBookingsQueryDto,
  ) {
    const { page, limit, status, from, to } = query;

    const where: Prisma.BookingWhereInput = {
      ...base,
      ...(status ? { status } : {}),
      ...(from || to
        ? {
            startDate: {
              ...(from ? { gte: parseDateOnly(from) } : {}),
              ...(to ? { lte: parseDateOnly(to) } : {}),
            },
          }
        : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.booking.findMany({
        where,
        select: LIST_SELECT,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.booking.count({ where }),
    ]);

    const data = rows.map((b) => ({
      id: b.id,
      status: b.status,
      startDate: b.startDate.toISOString().slice(0, 10),
      endDate: b.endDate.toISOString().slice(0, 10),
      fulfillment: b.fulfillment,
      customer: b.customer,
      eventType: b.eventType,
      rejectReason: b.rejectReason,
      total: b.rentalTotal
        .plus(b.serviceTotal)
        .plus(b.insuranceAmount)
        .toFixed(2),
      createdAt: b.createdAt,
    }));

    return { data, meta: buildPaginationMeta(total, page, limit) };
  }

    private toResponse(b: BookingWithRelations) {
    const total = b.rentalTotal.plus(b.serviceTotal).plus(b.insuranceAmount);
    return {
      id: b.id,
      status: b.status,
      startDate: b.startDate.toISOString().slice(0, 10),
      endDate: b.endDate.toISOString().slice(0, 10),
      address: b.address,
      fulfillment: b.fulfillment,
      customer: b.customer,
      eventType: b.eventType,
      rejectReason: b.rejectReason,
      pricing: {
        rentalTotal: b.rentalTotal.toFixed(2),
        serviceTotal: b.serviceTotal.toFixed(2),
        insurancePercent: b.insurancePercent.toFixed(2),
        insuranceAmount: b.insuranceAmount.toFixed(2),
        heldTotal: total.toFixed(2),
        cancellationFee: b.cancellationFee.toFixed(2),
         lateDays: b.lateDays,
        lateFee: b.lateFee.toFixed(2),
      },
      items: b.items.map((bi) => ({
        itemId: bi.itemId,
        name: bi.item.name,
        quantity: bi.quantity,
        dailyPrice: bi.priceSnapshot.toFixed(2),
      })),
      packages: b.packages.map((bp) => ({
        packageId: bp.packageId,
        name: bp.package.name,
        dailyPrice: bp.priceSnapshot.toFixed(2),
        items: bp.items.map((bi) => ({
          itemId: bi.itemId,
          name: bi.item.name,
          quantity: bi.quantity,
        })),
      })),
      inspections: b.inspections.map((i) => ({
        itemId: i.itemId,
        name: i.item.name,
        okQuantity: i.okQuantity,
        damagedQuantity: i.damagedQuantity,
        missingQuantity: i.missingQuantity,
        compensationAmount: i.compensationAmount.toFixed(2),
        notes: i.notes,
      })),
      reviewedAt: b.reviewedAt,
      deliveredAt: b.deliveredAt,
      returnedAt: b.returnedAt,
      cancelledAt: b.cancelledAt,
      createdAt: b.createdAt,
    };
  }

  private getInsurancePercent(): Prisma.Decimal {
    const raw = this.config.get<string | number>('INSURANCE_PERCENT') ?? 20;
    const percent = new Prisma.Decimal(raw);
    if (percent.isNaN() || percent.lt(0) || percent.gt(100)) {
      throw new InternalServerErrorException('Invalid INSURANCE_PERCENT');
    }
    return percent;
  }
}