import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { ErrorMessage } from 'src/common/constants/error-messages';
import { Order } from 'src/restaurant-operations/pos/orders/entities/order.entity';
import { LoyaltyCustomer } from 'src/growth/loyalty/loyalty-customer/entities/loyalty-customer.entity';
import { LoyaltyProgram } from 'src/growth/loyalty/loyalty-programs/entities/loyalty-program.entity';
import { LoyaltyCoupon } from 'src/growth/loyalty/loyalty-coupons/entities/loyalty-coupon.entity';
import { LoyaltyCouponStatus } from 'src/growth/loyalty/loyalty-coupons/constants/loyalty-coupons-status.enum';
import { LoyaltyPointTransaction } from 'src/growth/loyalty/loyalty-points-transaction/entities/loyalty-points-transaction.entity';
import { LoyaltyPointsSource } from 'src/growth/loyalty/loyalty-points-transaction/constants/loyalty-points-source.enum';
import { LoyaltyPointsLock } from 'src/growth/loyalty/loyalty-points-redemption/entities/loyalty-points-lock.entity';
import { LoyaltyPointsLockStatus } from 'src/growth/loyalty/loyalty-points-redemption/constants/loyalty-points-lock-status.enum';

import { Receipt } from '../receipts/entities/receipt.entity';
import { ReceiptItem } from '../receipt-item/entities/receipt-item.entity';
import { ReceiptTax } from '../receipt-tax/entities/receipt-tax.entity';
import { ReceiptsCalculationService } from '../receipts/receipts-calculation.service';
import { assertReceiptMutable } from '../receipts/utils/fiscal-lock.util';
import {
  assertMoneyInRange,
  centsToNumber,
  toCents,
} from '../receipts/utils/receipt-money.util';
import { ReceiptAuditLog } from '../receipts/audit/entities/receipt-audit-log.entity';
import { ReceiptAuditAction } from '../receipts/audit/receipt-audit-action.enum';
import {
  ReceiptActor,
  buildReceiptAuditEntry,
  snapshotTotals,
} from '../receipts/audit/receipt-audit.util';
import { ApplyLoyaltyDto } from './dto/apply-loyalty.dto';
import {
  AppliedLoyaltyDto,
  ApplyLoyaltyResponseDto,
} from './dto/apply-loyalty-response.dto';
import {
  CUSTOMER_MISMATCH_MESSAGE,
  NOTHING_TO_APPLY_MESSAGE,
  assertCouponRedeemable,
  assertPointsBalance,
  availablePoints,
  computeLoyaltyDiscount,
  redeemRateHundredths,
} from './receipt-loyalty.util';

interface ApplyLoyaltyRequest {
  receiptId: number;
  merchantId: number;
  loyaltyCustomerId: number;
  couponCode: string | null;
  pointsToRedeem: number;
  actor: ReceiptActor | null;
}

/**
 * Historia 12 de Billing API — redención de lealtad y cupones sobre un recibo
 * (POST /api/v1/billing/receipts/:id/apply-loyalty).
 *
 * En UNA transacción:
 * 1. Bloquea el recibo (FOR UPDATE) y exige que sea del merchant y editable (bloqueo fiscal).
 * 2. Valida el cliente de lealtad (programa del merchant, activo, y cliente del recibo), el
 *    cupón (del cliente, ACTIVE, sin vencer) y el saldo de puntos (mínimo del programa y
 *    saldo disponible = current_points − reservas activas; si no alcanza → 400
 *    "Insufficient loyalty points balance").
 * 3. Recalcula el recibo con el motor de la Historia 10, calcula el descuento (cupón hasta
 *    dejar el recibo en 0; puntos según redeem_points_per_currency, sin exceder el saldo del
 *    recibo), lo acumula en loyalty_discount y vuelve a recalcular: total_discount y
 *    grand_total quedan actualizados y persistidos.
 * 4. Descuenta los puntos del cliente con un asiento REDEMPTION en loyalty_point_transactions,
 *    marca el cupón REDEEMED (con la orden del recibo) y registra LOYALTY_APPLIED en el audit
 *    trail del recibo (Historia 6).
 * Cualquier error revierte todo.
 */
@Injectable()
export class ReceiptLoyaltyService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly calculation: ReceiptsCalculationService,
  ) {}

  async applyLoyalty(
    receiptId: number,
    dto: ApplyLoyaltyDto,
    merchantId: number,
    actor?: ReceiptActor | null,
  ): Promise<ApplyLoyaltyResponseDto> {
    if (!merchantId) {
      throw new ForbiddenException('You must be associated with a merchant');
    }
    if (!receiptId || receiptId <= 0) {
      throw new BadRequestException('Invalid receipt id');
    }
    const couponCode = dto.coupon_code?.trim() || null;
    const pointsToRedeem = dto.points_to_redeem ?? 0;
    if (!couponCode && pointsToRedeem <= 0) {
      throw new BadRequestException(NOTHING_TO_APPLY_MESSAGE);
    }

    const data = await this.dataSource.transaction((manager) =>
      this.applyInTransaction(manager, {
        receiptId,
        merchantId,
        loyaltyCustomerId: dto.loyalty_customer_id,
        couponCode,
        pointsToRedeem,
        actor: actor ?? null,
      }),
    );

    return {
      statusCode: 200,
      message: 'Loyalty rewards applied successfully',
      data,
    };
  }

  private async applyInTransaction(
    manager: EntityManager,
    request: ApplyLoyaltyRequest,
  ): Promise<AppliedLoyaltyDto> {
    const { receiptId, merchantId, couponCode, pointsToRedeem } = request;
    const now = new Date();

    // 1. Recibo del merchant, editable y bloqueado para esta transacción.
    const receiptRepo = manager.getRepository(Receipt);
    const receipt = await receiptRepo.findOne({
      where: { id: receiptId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!receipt) throw new NotFoundException('Receipt not found');
    if (receipt.merchant_id !== merchantId) {
      throw new ForbiddenException(
        'You can only access receipts from your merchant',
      );
    }
    assertReceiptMutable(receipt);

    // 2. Cliente de lealtad de un programa del merchant (fila bloqueada: saldo de puntos).
    const customerRepo = manager.getRepository(LoyaltyCustomer);
    const loyaltyCustomer = await customerRepo.findOne({
      where: { id: request.loyaltyCustomerId, is_active: true },
      lock: { mode: 'pessimistic_write' },
    });
    if (!loyaltyCustomer) {
      throw new NotFoundException(ErrorMessage.LOYALTY_CUSTOMER_NOT_FOUND);
    }
    const program = await manager.getRepository(LoyaltyProgram).findOne({
      where: { id: loyaltyCustomer.loyaltyProgramId },
    });
    if (!program || Number(program.merchantId) !== Number(merchantId)) {
      throw new NotFoundException(ErrorMessage.LOYALTY_CUSTOMER_NOT_FOUND);
    }
    if (program.is_active === false) {
      throw new BadRequestException('Loyalty program is not active');
    }

    // 3. Los puntos y cupones del cliente solo se aplican a sus propios recibos.
    const order = await manager.getRepository(Order).findOne({
      where: { id: receipt.order_id },
      select: { id: true, customer_id: true },
    });
    const receiptCustomerId =
      receipt.supplier_id != null
        ? null
        : (receipt.customer_id ?? order?.customer_id ?? null);
    if (
      receiptCustomerId == null ||
      Number(receiptCustomerId) !== Number(loyaltyCustomer.customerId)
    ) {
      throw new BadRequestException(CUSTOMER_MISMATCH_MESSAGE);
    }

    // 4. Cupón válido del cliente.
    let coupon: LoyaltyCoupon | null = null;
    let couponValueCents: bigint | null = null;
    if (couponCode) {
      coupon = await this.findCoupon(
        manager,
        couponCode,
        loyaltyCustomer,
        merchantId,
      );
      couponValueCents = assertCouponRedeemable(coupon, now);
    }

    // 5. Saldo de puntos (mínimo del programa y disponible − reservas activas).
    const balanceBefore = Number(loyaltyCustomer.currentPoints ?? 0);
    let reservedPoints = 0;
    if (pointsToRedeem > 0) {
      redeemRateHundredths(program.redeem_points_per_currency);
      reservedPoints = await this.reservedPoints(
        manager,
        loyaltyCustomer.id,
        now,
      );
      assertPointsBalance({
        pointsToRedeem,
        currentPoints: balanceBefore,
        reservedPoints,
        minPointsToRedeem: Number(program.min_points_to_redeem ?? 0),
      });
    }

    // 6. Recalcular el recibo y aplicar el descuento sobre lo que queda por cobrar.
    const items = await manager.getRepository(ReceiptItem).find({
      where: { receipt_id: receipt.id, is_active: true },
      order: { id: 'ASC' },
    });
    const taxes = await manager.getRepository(ReceiptTax).find({
      where: { receipt_id: receipt.id, is_active: true },
      order: { id: 'ASC' },
    });
    const current = this.calculation.calculate({
      items,
      taxes,
      fiscalData: receipt.fiscal_data ?? null,
      receiptDiscount: receipt.loyalty_discount,
    });
    const discount = computeLoyaltyDiscount({
      payableCents: toCents(current.grand_total),
      couponCents: couponValueCents,
      pointsToRedeem,
      redeemRate: program.redeem_points_per_currency,
    });

    const loyaltyDiscountCents =
      toCents(receipt.loyalty_discount) + discount.totalCents;
    assertMoneyInRange(loyaltyDiscountCents, 'Receipt loyalty_discount');
    await receiptRepo.update(
      { id: receipt.id },
      { loyalty_discount: centsToNumber(loyaltyDiscountCents) },
    );
    const totals = await this.calculation.recalculateWithManager(
      manager,
      receipt.id,
    );
    if (!totals) throw new NotFoundException('Receipt not found');

    // 7. Descuento de los puntos en el ledger del cliente.
    const label = receipt.invoice_number ?? `#${receipt.id}`;
    let balanceAfter = balanceBefore;
    let ledgerTransactionId: number | null = null;
    if (pointsToRedeem > 0) {
      balanceAfter = balanceBefore - pointsToRedeem;
      await customerRepo.update(
        { id: loyaltyCustomer.id },
        { currentPoints: balanceAfter },
      );
      const ledgerRepo = manager.getRepository(LoyaltyPointTransaction);
      const entry = await ledgerRepo.save(
        ledgerRepo.create({
          points: -pointsToRedeem,
          source: LoyaltyPointsSource.REDEMPTION,
          description: `Points redeemed on receipt ${label}`,
          loyaltyCustomerId: loyaltyCustomer.id,
          orderId: receipt.order_id,
          is_active: true,
        }),
      );
      ledgerTransactionId = entry?.id == null ? null : Number(entry.id);
    }

    // 8. El cupón queda canjeado en la orden del recibo.
    if (coupon) {
      await manager.getRepository(LoyaltyCoupon).update(
        { id: coupon.id },
        {
          status: LoyaltyCouponStatus.REDEEMED,
          redeemedAt: now,
          orderId: receipt.order_id,
        },
      );
    }

    // 9. Audit trail del recibo (Historia 6).
    const previous = snapshotTotals(receipt);
    const next = snapshotTotals(totals);
    await manager.getRepository(ReceiptAuditLog).save(
      buildReceiptAuditEntry({
        receipt,
        action: ReceiptAuditAction.LOYALTY_APPLIED,
        actor: request.actor,
        previous,
        next,
        metadata: {
          loyalty_customer_id: Number(loyaltyCustomer.id),
          coupon_id: coupon ? Number(coupon.id) : null,
          coupon_code: coupon?.code ?? null,
          coupon_discount: centsToNumber(discount.couponCents),
          points_redeemed: pointsToRedeem,
          points_discount: centsToNumber(discount.pointsCents),
          discount_applied: centsToNumber(discount.totalCents),
          loyalty_discount: centsToNumber(loyaltyDiscountCents),
          points_balance_before: balanceBefore,
          points_balance_after: balanceAfter,
          ledger_transaction_id: ledgerTransactionId,
        },
      }) as ReceiptAuditLog,
    );

    return {
      receipt_id: receipt.id,
      invoice_number: receipt.invoice_number ?? null,
      loyalty_customer_id: Number(loyaltyCustomer.id),
      currency: receipt.currency,
      subtotal: totals.subtotal,
      total_tax: totals.total_tax,
      total_discount: totals.total_discount,
      loyalty_discount: centsToNumber(loyaltyDiscountCents),
      grand_total: totals.grand_total,
      previous_total_discount: previous.total_discount,
      previous_grand_total: previous.grand_total,
      discount_applied: centsToNumber(discount.totalCents),
      coupon: coupon
        ? {
            id: Number(coupon.id),
            code: coupon.code,
            discount_value: centsToNumber(couponValueCents ?? 0n),
            discount_applied: centsToNumber(discount.couponCents),
          }
        : null,
      points:
        pointsToRedeem > 0
          ? {
              points_redeemed: pointsToRedeem,
              discount_applied: centsToNumber(discount.pointsCents),
              balance_before: balanceBefore,
              balance_after: balanceAfter,
              available_after: availablePoints(balanceAfter, reservedPoints),
              ledger_transaction_id: ledgerTransactionId,
            }
          : null,
    };
  }

  /**
   * Cupón activo por código (fila bloqueada para que no se canjee dos veces). 404 si no existe
   * o es de otro merchant; 400 si es de otro cliente de lealtad del merchant.
   */
  private async findCoupon(
    manager: EntityManager,
    code: string,
    loyaltyCustomer: LoyaltyCustomer,
    merchantId: number,
  ): Promise<LoyaltyCoupon> {
    const coupon = await manager.getRepository(LoyaltyCoupon).findOne({
      where: { code, is_active: true },
      lock: { mode: 'pessimistic_write' },
    });
    if (!coupon) throw new NotFoundException(`Coupon ${code} not found`);
    if (Number(coupon.loyaltyCustomerId) !== Number(loyaltyCustomer.id)) {
      const owner = await manager.getRepository(LoyaltyCustomer).findOne({
        where: { id: coupon.loyaltyCustomerId },
        relations: { loyaltyProgram: true },
      });
      if (Number(owner?.loyaltyProgram?.merchantId) !== Number(merchantId)) {
        throw new NotFoundException(`Coupon ${code} not found`);
      }
      throw new BadRequestException(
        `Coupon ${code} does not belong to this loyalty customer`,
      );
    }
    return coupon;
  }

  /** Puntos reservados por locks RESERVED vigentes del POS (no se pueden volver a gastar). */
  private async reservedPoints(
    manager: EntityManager,
    loyaltyCustomerId: number,
    now: Date,
  ): Promise<number> {
    const raw = await manager
      .getRepository(LoyaltyPointsLock)
      .createQueryBuilder('l')
      .select('COALESCE(SUM(l.reserved_points), 0)', 'sum')
      .where('l.loyalty_customer_id = :loyaltyCustomerId', {
        loyaltyCustomerId,
      })
      .andWhere('l.status = :status', {
        status: LoyaltyPointsLockStatus.RESERVED,
      })
      .andWhere('l.expires_at > :now', { now })
      .getRawOne<{ sum: string | number | null }>();
    const sum = Number(raw?.sum ?? 0);
    return Number.isFinite(sum) ? sum : 0;
  }
}
