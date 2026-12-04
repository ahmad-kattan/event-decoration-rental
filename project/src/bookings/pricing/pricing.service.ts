import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { Fulfillment } from '../../generated/prisma/enums.js';
import { diffDaysInclusive } from '../booking-dates.util.js';

export interface PricingItem {
  quantity: number;
  dailyPrice: Prisma.Decimal;
  deliveryInstallFee: Prisma.Decimal;
}

export interface PricingPackage {
  dailyPrice: Prisma.Decimal;
  /** The package's contents; only the fee matters for pricing. */
  items: { quantity: number; deliveryInstallFee: Prisma.Decimal }[];
}

export interface QuoteInput {
  start: Date;
  end: Date;
  items: PricingItem[];
  packages: PricingPackage[];
  fulfillment: Fulfillment;
  insurancePercent: Prisma.Decimal;
}

export interface QuoteResult {
  days: number;
  rentalTotal: Prisma.Decimal;
  serviceTotal: Prisma.Decimal;
  insurancePercent: Prisma.Decimal;
  insuranceAmount: Prisma.Decimal;
  total: Prisma.Decimal;
}

const ZERO = new Prisma.Decimal(0);

/** Pure pricing rules. No database access on purpose. */
@Injectable()
export class PricingService {
  calcDays(start: Date, end: Date): number {
    return diffDaysInclusive(start, end);
  }

  round(value: Prisma.Decimal): Prisma.Decimal {
    return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  }

  /** Items: quantity x dailyPrice x days. Packages: dailyPrice x days. */
  calcRental(
    items: PricingItem[],
    packages: PricingPackage[],
    days: number,
  ): Prisma.Decimal {
    const d = new Prisma.Decimal(days);
    const itemsTotal = items.reduce(
      (sum, i) => sum.plus(i.dailyPrice.mul(i.quantity).mul(d)),
      ZERO,
    );
    const packagesTotal = packages.reduce(
      (sum, p) => sum.plus(p.dailyPrice.mul(d)),
      ZERO,
    );
    return this.round(itemsTotal.plus(packagesTotal));
  }

  /**
   * Delivery + install fee: flat per piece (NOT multiplied by days).
   * Counts the contents of each package too. Zero for SELF_PICKUP.
   */
  calcService(
    items: PricingItem[],
    packages: PricingPackage[],
    fulfillment: Fulfillment,
  ): Prisma.Decimal {
    if (fulfillment !== Fulfillment.DELIVERY) return ZERO;

    const itemsFee = items.reduce(
      (sum, i) => sum.plus(i.deliveryInstallFee.mul(i.quantity)),
      ZERO,
    );
    const packagesFee = packages.reduce(
      (sum, p) =>
        sum.plus(
          p.items.reduce(
            (s, pi) => s.plus(pi.deliveryInstallFee.mul(pi.quantity)),
            ZERO,
          ),
        ),
      ZERO,
    );
    return this.round(itemsFee.plus(packagesFee));
  }

  /** Insurance is a percentage of rentalTotal only (not the service fee). */
  calcInsurance(
    rentalTotal: Prisma.Decimal,
    percent: Prisma.Decimal,
  ): Prisma.Decimal {
    return this.round(rentalTotal.mul(percent).div(100));
  }

  /** Single source of truth: used by quote now and by create-booking later. */
  calcQuote(input: QuoteInput): QuoteResult {
    const days = this.calcDays(input.start, input.end);
    const rentalTotal = this.calcRental(input.items, input.packages, days);
    const serviceTotal = this.calcService(
      input.items,
      input.packages,
      input.fulfillment,
    );
    const insuranceAmount = this.calcInsurance(
      rentalTotal,
      input.insurancePercent,
    );
    return {
      days,
      rentalTotal,
      serviceTotal,
      insurancePercent: input.insurancePercent,
      insuranceAmount,
      total: rentalTotal.plus(serviceTotal).plus(insuranceAmount),
    };
  }
}
