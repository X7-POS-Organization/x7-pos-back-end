import { BadRequestException } from '@nestjs/common';
import { LoyaltyCouponStatus } from 'src/growth/loyalty/loyalty-coupons/constants/loyalty-coupons-status.enum';
import {
  DecimalInput,
  formatScaled,
  toCents,
  toScaledInt,
} from '../receipts/utils/receipt-money.util';

/**
 * Reglas puras de la redención de lealtad sobre un recibo (Historia 12 de Billing API).
 * Aritmética exacta en centavos (bigint), igual que el motor de cálculo de recibos.
 */

/** Mismo mensaje que el canje de puntos del POS (LoyaltyPointsRedemptionService). */
export const INSUFFICIENT_POINTS_MESSAGE =
  'Insufficient loyalty points balance';

export const NOTHING_TO_APPLY_MESSAGE =
  'Provide a coupon_code and/or points_to_redeem greater than 0';

export const REDEEM_RATE_NOT_CONFIGURED_MESSAGE =
  'Loyalty program redemption exchange rate is not configured';

export const CUSTOMER_MISMATCH_MESSAGE =
  'Receipt customer does not match loyalty customer';

/** Datos del cupón que deciden si se puede aplicar. */
export interface RedeemableCoupon {
  code: string;
  status: LoyaltyCouponStatus;
  expiresAt: Date | string | null;
  discountValue: DecimalInput;
}

/**
 * Valida un cupón (400 con un mensaje claro si no sirve): debe estar ACTIVE, no vencido y con
 * un valor de descuento mayor que 0. Devuelve su valor en centavos.
 */
export function assertCouponRedeemable(
  coupon: RedeemableCoupon,
  now: Date = new Date(),
): bigint {
  if (coupon.status !== LoyaltyCouponStatus.ACTIVE) {
    throw new BadRequestException(
      `Coupon ${coupon.code} is ${coupon.status} and cannot be applied`,
    );
  }
  const expiresAt = coupon.expiresAt ? new Date(coupon.expiresAt) : null;
  if (!expiresAt || Number.isNaN(expiresAt.getTime())) {
    throw new BadRequestException(
      `Coupon ${coupon.code} has no valid expiration date`,
    );
  }
  if (expiresAt.getTime() <= now.getTime()) {
    throw new BadRequestException(
      `Coupon ${coupon.code} expired on ${expiresAt.toISOString()}`,
    );
  }
  const value = toCents(coupon.discountValue);
  if (value <= 0n) {
    throw new BadRequestException(
      `Coupon ${coupon.code} has no discount value`,
    );
  }
  return value;
}

/**
 * Tasa de canje del programa (`redeem_points_per_currency`: puntos por 1 unidad de moneda,
 * p. ej. 100 → 100 puntos = 1.00) en centésimas. 400 si no está configurada.
 */
export function redeemRateHundredths(redeemRate: DecimalInput): bigint {
  const rate = toScaledInt(redeemRate, 2);
  if (rate <= 0n) {
    throw new BadRequestException(REDEEM_RATE_NOT_CONFIGURED_MESSAGE);
  }
  return rate;
}

/** Valor en centavos de `points` puntos (redondeo hacia abajo: nunca más de lo que valen). */
export function pointsToCents(
  points: number,
  redeemRate: DecimalInput,
): bigint {
  const rate = redeemRateHundredths(redeemRate);
  return (BigInt(points) * 10_000n) / rate;
}

/** Mayor cantidad de puntos cuyo valor (pointsToCents) cabe en `cents`. */
export function maxPointsForCents(
  cents: bigint,
  redeemRate: DecimalInput,
): number {
  if (cents <= 0n) return 0;
  const rate = redeemRateHundredths(redeemRate);
  return Number(((cents + 1n) * rate - 1n) / 10_000n);
}

/** Puntos disponibles = saldo actual − reservas activas (locks del POS), nunca negativo. */
export function availablePoints(
  currentPoints: number,
  reservedPoints: number,
): number {
  return Math.max(0, Math.floor(currentPoints) - Math.floor(reservedPoints));
}

/**
 * Valida el saldo de puntos del cliente: 400 si pide menos que el mínimo del programa o más
 * de lo disponible ("Insufficient loyalty points balance").
 */
export function assertPointsBalance(params: {
  pointsToRedeem: number;
  currentPoints: number;
  reservedPoints: number;
  minPointsToRedeem: number;
}): { available: number } {
  const { pointsToRedeem, currentPoints, reservedPoints } = params;
  const minPoints = Math.max(0, Math.floor(params.minPointsToRedeem || 0));
  if (pointsToRedeem < minPoints) {
    throw new BadRequestException(
      `At least ${minPoints} loyalty points must be redeemed at once`,
    );
  }
  const available = availablePoints(currentPoints, reservedPoints);
  if (pointsToRedeem > available) {
    throw new BadRequestException(
      `${INSUFFICIENT_POINTS_MESSAGE}: ${available} points available, ${pointsToRedeem} requested`,
    );
  }
  return { available };
}

export interface LoyaltyDiscountBreakdown {
  /** Lo que se descuenta por el cupón (su valor, como mucho lo que queda por cobrar). */
  couponCents: bigint;
  /** Lo que se descuenta por los puntos canjeados. */
  pointsCents: bigint;
  totalCents: bigint;
}

/**
 * Descuento a aplicar sobre lo que queda por cobrar del recibo (`payableCents`, su grand_total
 * recalculado):
 * 1. El cupón descuenta su valor; si vale más que el recibo, solo hasta dejarlo en 0 (se
 *    consume entero, no hay vuelto).
 * 2. Los puntos descuentan points / tasa; deben caber en lo que queda tras el cupón (400 con el
 *    máximo canjeable) para no gastar puntos de más.
 */
export function computeLoyaltyDiscount(params: {
  payableCents: bigint;
  couponCents: bigint | null;
  pointsToRedeem: number;
  redeemRate: DecimalInput;
}): LoyaltyDiscountBreakdown {
  const { payableCents, pointsToRedeem, redeemRate } = params;
  if (payableCents <= 0n) {
    throw new BadRequestException(
      'Receipt grand_total is already 0; there is nothing left to discount',
    );
  }

  const couponValue = params.couponCents ?? 0n;
  const couponCents = couponValue < payableCents ? couponValue : payableCents;
  const remaining = payableCents - couponCents;

  let pointsCents = 0n;
  if (pointsToRedeem > 0) {
    pointsCents = pointsToCents(pointsToRedeem, redeemRate);
    if (pointsCents <= 0n) {
      throw new BadRequestException(
        `points_to_redeem (${pointsToRedeem}) is worth less than 0.01 at the program exchange rate`,
      );
    }
    if (pointsCents > remaining) {
      throw new BadRequestException(
        `points_to_redeem (${pointsToRedeem}, worth ${formatScaled(pointsCents)}) exceeds the receipt balance (${formatScaled(remaining)}): at most ${maxPointsForCents(remaining, redeemRate)} points can be redeemed on this receipt`,
      );
    }
  }

  return { couponCents, pointsCents, totalCents: couponCents + pointsCents };
}
