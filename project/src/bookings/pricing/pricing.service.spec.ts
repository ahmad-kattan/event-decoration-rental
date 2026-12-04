import { Prisma } from '../../generated/prisma/client.js';
import { Fulfillment } from '../../generated/prisma/enums.js';
import { PricingService } from './pricing.service.js';

const D = (v: string | number) => new Prisma.Decimal(v);
const date = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('PricingService', () => {
  const pricing = new PricingService();

  describe('calcDays', () => {
    it('counts a single day as 1', () => {
      expect(pricing.calcDays(date('2026-12-10'), date('2026-12-10'))).toBe(1);
    });
    it('counts both ends (10th to 12th = 3)', () => {
      expect(pricing.calcDays(date('2026-12-10'), date('2026-12-12'))).toBe(3);
    });
    it('is DST-safe', () => {
      expect(pricing.calcDays(date('2026-03-28'), date('2026-03-30'))).toBe(3);
    });
  });

  describe('calcQuote', () => {
    const chairs = {
      quantity: 10,
      dailyPrice: D(5),
      deliveryInstallFee: D(5),
    };
    const pack = {
      dailyPrice: D(100),
      items: [{ quantity: 1, deliveryInstallFee: D(0) }],
    };

    it('matches the worked example: 450 + 50 + 90 = 590', () => {
      const q = pricing.calcQuote({
        start: date('2026-12-10'),
        end: date('2026-12-12'),
        items: [chairs],
        packages: [pack],
        fulfillment: Fulfillment.DELIVERY,
        insurancePercent: D(20),
      });
      expect(q.days).toBe(3);
      expect(q.rentalTotal.toFixed(2)).toBe('450.00');
      expect(q.serviceTotal.toFixed(2)).toBe('50.00');
      expect(q.insuranceAmount.toFixed(2)).toBe('90.00');
      expect(q.total.toFixed(2)).toBe('590.00');
    });

    it('has zero service fee for SELF_PICKUP', () => {
      const q = pricing.calcQuote({
        start: date('2026-12-10'),
        end: date('2026-12-12'),
        items: [chairs],
        packages: [],
        fulfillment: Fulfillment.SELF_PICKUP,
        insurancePercent: D(20),
      });
      expect(q.serviceTotal.toFixed(2)).toBe('0.00');
    });

    it('does not multiply the delivery fee by days', () => {
      const run = (end: string) =>
        pricing
          .calcQuote({
            start: date('2026-12-10'),
            end: date(end),
            items: [chairs],
            packages: [],
            fulfillment: Fulfillment.DELIVERY,
            insurancePercent: D(20),
          })
          .serviceTotal.toFixed(2);
      expect(run('2026-12-10')).toBe(run('2026-12-14'));
    });

    it('counts package contents in the delivery fee', () => {
      const q = pricing.calcQuote({
        start: date('2026-12-10'),
        end: date('2026-12-10'),
        items: [],
        packages: [
          {
            dailyPrice: D(100),
            items: [{ quantity: 2, deliveryInstallFee: D(4) }],
          },
        ],
        fulfillment: Fulfillment.DELIVERY,
        insurancePercent: D(20),
      });
      expect(q.serviceTotal.toFixed(2)).toBe('8.00');
    });

    it('rounds half up to 2 decimals (4.9995 -> 5.00)', () => {
      const q = pricing.calcQuote({
        start: date('2026-12-10'),
        end: date('2026-12-10'),
        items: [
          { quantity: 1, dailyPrice: D('33.33'), deliveryInstallFee: D(0) },
        ],
        packages: [],
        fulfillment: Fulfillment.SELF_PICKUP,
        insurancePercent: D(15),
      });
      expect(q.insuranceAmount.toFixed(2)).toBe('5.00');
    });
  });
});
