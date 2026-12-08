import { BadRequestException } from '@nestjs/common';
import { LoyaltyCouponStatus } from 'src/growth/loyalty/loyalty-coupons/constants/loyalty-coupons-status.enum';
import {
  INSUFFICIENT_POINTS_MESSAGE,
  REDEEM_RATE_NOT_CONFIGURED_MESSAGE,
  assertCouponRedeemable,
  assertPointsBalance,
  availablePoints,
  computeLoyaltyDiscount,
  maxPointsForCents,
  pointsToCents,
} from './receipt-loyalty.util';

const NOW = new Date('2026-12-06T12:00:00Z');

describe('receipt-loyalty.util (Historia 12 de Billing API)', () => {
  describe('assertCouponRedeemable', () => {
    const coupon = {
      code: 'WELCOME10',
      status: LoyaltyCouponStatus.ACTIVE,
      expiresAt: new Date('2026-12-31T23:59:59Z'),
      discountValue: '10.50',
    };

    it('returns the coupon value in cents for an active, unexpired coupon', () => {
      expect(assertCouponRedeemable(coupon, NOW)).toBe(1050n);
    });

    it('rejects redeemed, expired, cancelled and inactive-status coupons', () => {
      for (const status of [
        LoyaltyCouponStatus.REDEEMED,
        LoyaltyCouponStatus.EXPIRED,
        LoyaltyCouponStatus.CANCELLED,
      ]) {
        expect(() =>
          assertCouponRedeemable({ ...coupon, status }, NOW),
        ).toThrow(`Coupon WELCOME10 is ${status} and cannot be applied`);
      }
    });

    it('rejects a coupon whose expiration date already passed', () => {
      expect(() =>
        assertCouponRedeemable(
          { ...coupon, expiresAt: new Date('2026-12-06T11:59:59Z') },
          NOW,
        ),
      ).toThrow('Coupon WELCOME10 expired on 2026-12-06T11:59:59.000Z');
      expect(() =>
        assertCouponRedeemable({ ...coupon, expiresAt: null }, NOW),
      ).toThrow(BadRequestException);
    });

    it('rejects a coupon without discount value', () => {
      expect(() =>
        assertCouponRedeemable({ ...coupon, discountValue: '0.00' }, NOW),
      ).toThrow('Coupon WELCOME10 has no discount value');
    });
  });

  describe('points ↔ money', () => {
    it('converts points with redeem_points_per_currency, rounding down', () => {
      expect(pointsToCents(500, '100.00')).toBe(500n); // 500 pts = 5.00
      expect(pointsToCents(250, 100)).toBe(250n);
      expect(pointsToCents(3, '1.00')).toBe(300n);
      expect(pointsToCents(1, '3.00')).toBe(33n); // 0.333… → 0.33
    });

    it('answers 400 when the exchange rate is not configured', () => {
      expect(() => pointsToCents(100, 0)).toThrow(
        REDEEM_RATE_NOT_CONFIGURED_MESSAGE,
      );
      expect(() => pointsToCents(100, null)).toThrow(BadRequestException);
    });

    it('maxPointsForCents is the largest amount whose value fits', () => {
      for (const [cents, rate] of [
        [100n, '3.00'],
        [1n, '99.99'],
        [10_400n, '100.00'],
        [7n, '0.50'],
      ] as const) {
        const max = maxPointsForCents(cents, rate);
        expect(pointsToCents(max, rate) <= cents).toBe(true);
        expect(pointsToCents(max + 1, rate) > cents).toBe(true);
      }
      expect(maxPointsForCents(0n, '100.00')).toBe(0);
    });
  });

  describe('assertPointsBalance', () => {
    it('accepts a request within the available balance', () => {
      expect(
        assertPointsBalance({
          pointsToRedeem: 500,
          currentPoints: 1200,
          reservedPoints: 200,
          minPointsToRedeem: 100,
        }),
      ).toEqual({ available: 1000 });
    });

    it('answers the insufficient balance validation error', () => {
      expect(() =>
        assertPointsBalance({
          pointsToRedeem: 500,
          currentPoints: 300,
          reservedPoints: 0,
          minPointsToRedeem: 0,
        }),
      ).toThrow(
        new BadRequestException(
          `${INSUFFICIENT_POINTS_MESSAGE}: 300 points available, 500 requested`,
        ),
      );
    });

    it('counts active reservations as unavailable', () => {
      expect(() =>
        assertPointsBalance({
          pointsToRedeem: 500,
          currentPoints: 600,
          reservedPoints: 200,
          minPointsToRedeem: 0,
        }),
      ).toThrow(INSUFFICIENT_POINTS_MESSAGE);
      expect(availablePoints(100, 250)).toBe(0);
    });

    it('enforces the program minimum', () => {
      expect(() =>
        assertPointsBalance({
          pointsToRedeem: 50,
          currentPoints: 1000,
          reservedPoints: 0,
          minPointsToRedeem: 100,
        }),
      ).toThrow('At least 100 loyalty points must be redeemed at once');
    });
  });

  describe('computeLoyaltyDiscount', () => {
    it('adds the coupon value and the points value', () => {
      expect(
        computeLoyaltyDiscount({
          payableCents: 11_900n,
          couponCents: 1_000n,
          pointsToRedeem: 500,
          redeemRate: '100.00',
        }),
      ).toEqual({ couponCents: 1_000n, pointsCents: 500n, totalCents: 1_500n });
    });

    it('caps the coupon at the receipt balance', () => {
      expect(
        computeLoyaltyDiscount({
          payableCents: 800n,
          couponCents: 1_000n,
          pointsToRedeem: 0,
          redeemRate: null,
        }),
      ).toEqual({ couponCents: 800n, pointsCents: 0n, totalCents: 800n });
    });

    it('rejects points worth more than what is left after the coupon', () => {
      expect(() =>
        computeLoyaltyDiscount({
          payableCents: 1_500n,
          couponCents: 1_000n,
          pointsToRedeem: 600,
          redeemRate: '100.00',
        }),
      ).toThrow(
        'points_to_redeem (600, worth 6.00) exceeds the receipt balance (5.00): at most 500 points can be redeemed on this receipt',
      );
    });

    it('rejects points worth less than one cent and receipts already at 0', () => {
      expect(() =>
        computeLoyaltyDiscount({
          payableCents: 1_000n,
          couponCents: null,
          pointsToRedeem: 1,
          redeemRate: '1000.00',
        }),
      ).toThrow(BadRequestException);
      expect(() =>
        computeLoyaltyDiscount({
          payableCents: 0n,
          couponCents: 500n,
          pointsToRedeem: 0,
          redeemRate: '100.00',
        }),
      ).toThrow('Receipt grand_total is already 0');
    });
  });
});
