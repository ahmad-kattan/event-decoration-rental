import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js'; // adjust path
import type { AuthUser } from '../common/type/auth-user.type.js';
import { assertValidRange, parseDateOnly } from './booking-dates.util.js';
import { AvailabilityService } from './availability/availability.service.js';
import { PricingService } from './pricing/pricing.service.js';
import { QuoteBookingDto } from './dto/quote-booking.dto.js';

@Injectable()
export class QuoteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
    private readonly availability: AvailabilityService,
    private readonly config: ConfigService,
  ) {}

  async quote(dto: QuoteBookingDto, user: AuthUser) {
    const start = parseDateOnly(dto.startDate);
    const end = parseDateOnly(dto.endDate);
    assertValidRange(start, end);

    const requestedItems = dto.items ?? [];
    const packageIds = dto.packageIds ?? [];
    if (requestedItems.length === 0 && packageIds.length === 0) {
      throw new BadRequestException('Select at least one item or package');
    }

    // 1) Load active items and packages (with contents)
    const [items, packages] = await Promise.all([
      this.prisma.item.findMany({
        where: {
          id: { in: requestedItems.map((i) => i.itemId) },
          isActive: true,
        },
        select: {
          id: true,
          name: true,
          dailyPrice: true,
          deliveryInstallFee: true,
        },
      }),
      this.prisma.package.findMany({
        where: { id: { in: packageIds }, isActive: true },
        include: {
          items: {
            include: {
              item: {
                select: {
                  id: true,
                  name: true,
                  deliveryInstallFee: true,
                  isActive: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const itemById = new Map(items.map((i) => [i.id, i]));
    const missingItems = requestedItems
      .filter((i) => !itemById.has(i.itemId))
      .map((i) => i.itemId);
    if (missingItems.length > 0) {
      throw new BadRequestException(
        `Items not found or inactive: ${missingItems.join(', ')}`,
      );
    }

    const packageById = new Map(packages.map((p) => [p.id, p]));
    const missingPackages = packageIds.filter((id) => !packageById.has(id));
    if (missingPackages.length > 0) {
      throw new BadRequestException(
        `Packages not found or inactive: ${missingPackages.join(', ')}`,
      );
    }
    for (const p of packages) {
      const inactive = p.items.find((pi) => !pi.item.isActive);
      if (inactive) {
        throw new BadRequestException(
          `Package "${p.name}" contains an unavailable item: ${inactive.item.name}`,
        );
      }
    }

    // 2) Required quantity per item = individual + package contents
    const required = new Map<number, number>();
    const names = new Map<number, string>();
    const addRequired = (id: number, qty: number) =>
      required.set(id, (required.get(id) ?? 0) + qty);

    for (const i of requestedItems) {
      addRequired(i.itemId, i.quantity);
      names.set(i.itemId, itemById.get(i.itemId)!.name);
    }
    for (const p of packages) {
      for (const pi of p.items) {
        addRequired(pi.itemId, pi.quantity);
        names.set(pi.itemId, pi.item.name);
      }
    }

    // 3) Availability
    const availability = await this.availability.getAvailability(
      [...required.keys()],
      start,
      end,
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
          name: names.get(itemId) ?? `#${itemId}`,
          required: qty,
          available,
        });
      }
    }

    // 4) Pricing
    const insurancePercent = this.getInsurancePercent();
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
          deliveryInstallFee: pi.item.deliveryInstallFee,
        })),
      })),
    });

    // 5) Wallet
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId: user.userId },
      select: { availableBalance: true },
    });
    const balance = wallet?.availableBalance ?? new Prisma.Decimal(0);

    const days = new Prisma.Decimal(quote.days);
    return {
      startDate: dto.startDate,
      endDate: dto.endDate,
      days: quote.days,
      fulfillment: dto.fulfillment,
      available: shortages.length === 0,
      shortages,
      lines: {
        items: requestedItems.map((i) => {
          const item = itemById.get(i.itemId)!;
          return {
            name: item.name,
            itemId: item.id,
            quantity: i.quantity,
            dailyPrice: item.dailyPrice.toFixed(2),
            subtotal: item.dailyPrice.mul(i.quantity).mul(days).toFixed(2),
          };
        }),
        packages: packages.map((p) => ({
          packageId: p.id,
          name: p.name,
          dailyPrice: p.dailyPrice.toFixed(2),
          subtotal: p.dailyPrice.mul(days).toFixed(2),
          items: p.items.map((pi) => ({
            itemId: pi.itemId,
            name: pi.item.name,
            quantity: pi.quantity,
          })),
        })),
      },
      pricing: {
        rentalTotal: quote.rentalTotal.toFixed(2),
        serviceTotal: quote.serviceTotal.toFixed(2),
        insurancePercent: quote.insurancePercent.toFixed(2),
        insuranceAmount: quote.insuranceAmount.toFixed(2),
        total: quote.total.toFixed(2),
      },
      wallet: {
        availableBalance: balance.toFixed(2),
        enough: balance.gte(quote.total),
      },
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
