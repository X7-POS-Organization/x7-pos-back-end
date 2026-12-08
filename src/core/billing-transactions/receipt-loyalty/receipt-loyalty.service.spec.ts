/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-explicit-any */

import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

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
import { ReceiptTaxScope } from '../receipt-tax/constants/receipt-tax-scope.enum';
import { ReceiptsCalculationService } from '../receipts/receipts-calculation.service';
import { ReceiptAuditLog } from '../receipts/audit/entities/receipt-audit-log.entity';
import { ReceiptAuditAction } from '../receipts/audit/receipt-audit-action.enum';
import { ReceiptLoyaltyService } from './receipt-loyalty.service';
import { INSUFFICIENT_POINTS_MESSAGE } from './receipt-loyalty.util';

const LOCK_MESSAGE = 'Receipt is fiscally locked and cannot be modified.';
const MERCHANT_ID = 1;
const actor = { id: 7, role: 'merchant_user' };

/**
 * Base de datos en memoria de una transacción: el recibo 120 (orden 88 del cliente 30) con
 * una línea de 100.00 y un IVA de recibo del 19 % → grand_total 119.00; el cliente de lealtad
 * 5 (cliente 30, programa 2 del merchant 1, 1200 puntos) y su cupón WELCOME10 de 10.00.
 */
function createDb() {
  const db = {
    receipt: {
      id: 120,
      merchant_id: MERCHANT_ID,
      order_id: 88,
      invoice_number: 'INV-000120',
      currency: 'USD',
      fiscal_data: null as string | null,
      subtotal: '100.00',
      total_tax: '19.00',
      total_discount: '0.00',
      loyalty_discount: '0.00',
      grand_total: '119.00',
      is_active: true,
      is_locked: false,
      customer_id: null as number | null,
      supplier_id: null as number | null,
    } as Record<string, unknown> | null,
    items: [{ id: 1, subtotal: '100.00', discount_amount: '0.00' }],
    taxes: [
      {
        id: 10,
        receipt_item_id: null,
        name: 'IVA',
        rate: '19.00',
        amount: '19.00',
        scope: ReceiptTaxScope.RECEIPT,
      },
    ],
    order: { id: 88, customer_id: 30 } as Record<string, unknown> | null,
    loyaltyCustomers: new Map<number, Record<string, unknown>>([
      [
        5,
        {
          id: 5,
          customerId: 30,
          loyaltyProgramId: 2,
          currentPoints: 1200,
          is_active: true,
        },
      ],
      [
        6,
        {
          id: 6,
          customerId: 31,
          loyaltyProgramId: 2,
          currentPoints: 50,
          is_active: true,
          loyaltyProgram: { id: 2, merchantId: MERCHANT_ID },
        },
      ],
      [
        8,
        {
          id: 8,
          customerId: 40,
          loyaltyProgramId: 3,
          currentPoints: 50,
          is_active: true,
          loyaltyProgram: { id: 3, merchantId: 9 },
        },
      ],
    ]),
    programs: new Map<number, Record<string, unknown>>([
      [
        2,
        {
          id: 2,
          merchantId: MERCHANT_ID,
          is_active: true,
          redeem_points_per_currency: '100.00',
          min_points_to_redeem: 100,
        },
      ],
      [
        3,
        {
          id: 3,
          merchantId: 9,
          is_active: true,
          redeem_points_per_currency: '100.00',
          min_points_to_redeem: 0,
        },
      ],
    ]),
    coupons: new Map<string, Record<string, unknown>>([
      [
        'WELCOME10',
        {
          id: 3,
          code: 'WELCOME10',
          loyaltyCustomerId: 5,
          status: LoyaltyCouponStatus.ACTIVE,
          discountValue: '10.00',
          expiresAt: new Date('2099-01-01T00:00:00Z'),
          is_active: true,
        },
      ],
    ]),
    reservedPoints: 0,
  };
  return db;
}

describe('ReceiptLoyaltyService (Historia 12 — POST /api/v1/billing/receipts/:id/apply-loyalty)', () => {
  let db: ReturnType<typeof createDb>;

  const receiptRepo = {
    findOne: jest.fn(() =>
      Promise.resolve(db.receipt ? { ...db.receipt } : null),
    ),
    update: jest.fn((_criteria: unknown, values: Record<string, unknown>) => {
      Object.assign(db.receipt as object, values);
      return Promise.resolve({ affected: 1 });
    }),
  };
  const itemRepo = { find: jest.fn(() => Promise.resolve(db.items)) };
  const taxRepo = {
    find: jest.fn(() => Promise.resolve(db.taxes)),
    update: jest.fn(),
  };
  const orderRepo = {
    findOne: jest.fn(() => Promise.resolve(db.order)),
  };
  const loyaltyCustomerRepo = {
    findOne: jest.fn(({ where }: { where: { id: number } }) => {
      const row = db.loyaltyCustomers.get(Number(where.id));
      return Promise.resolve(row ? { ...row } : null);
    }),
    update: jest.fn(),
  };
  const programRepo = {
    findOne: jest.fn(({ where }: { where: { id: number } }) =>
      Promise.resolve(db.programs.get(Number(where.id)) ?? null),
    ),
  };
  const couponRepo = {
    findOne: jest.fn(({ where }: { where: { code: string } }) => {
      const row = db.coupons.get(where.code);
      return Promise.resolve(row ? { ...row } : null);
    }),
    update: jest.fn(),
  };
  const ledgerRepo = {
    create: jest.fn((data: object) => data),
    save: jest.fn((data: object) => Promise.resolve({ id: 41, ...data })),
  };
  const lockQb: any = {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getRawOne: jest.fn(() => Promise.resolve({ sum: db.reservedPoints })),
  };
  const lockRepo = { createQueryBuilder: jest.fn(() => lockQb) };
  const auditRepo = { save: jest.fn((row: object) => Promise.resolve(row)) };

  const repositories = new Map<unknown, unknown>([
    [Receipt, receiptRepo],
    [ReceiptItem, itemRepo],
    [ReceiptTax, taxRepo],
    [Order, orderRepo],
    [LoyaltyCustomer, loyaltyCustomerRepo],
    [LoyaltyProgram, programRepo],
    [LoyaltyCoupon, couponRepo],
    [LoyaltyPointTransaction, ledgerRepo],
    [LoyaltyPointsLock, lockRepo],
    [ReceiptAuditLog, auditRepo],
  ]);
  const manager = {
    getRepository: jest.fn((entity: unknown) => {
      const repo = repositories.get(entity);
      if (!repo) throw new Error('unexpected repository');
      return repo;
    }),
  };
  const dataSource = {
    transaction: jest.fn((work: (m: typeof manager) => unknown) =>
      Promise.resolve().then(() => work(manager)),
    ),
  };
  // Motor de cálculo real (Historia 10): el recálculo corre con el manager de la transacción.
  const calculation = new ReceiptsCalculationService(
    dataSource as unknown as DataSource,
  );
  const service = new ReceiptLoyaltyService(
    dataSource as unknown as DataSource,
    calculation,
  );

  /** Ninguna escritura llegó a la base (validación fallida antes de aplicar). */
  const expectNothingWritten = () => {
    expect(receiptRepo.update).not.toHaveBeenCalled();
    expect(loyaltyCustomerRepo.update).not.toHaveBeenCalled();
    expect(ledgerRepo.save).not.toHaveBeenCalled();
    expect(couponRepo.update).not.toHaveBeenCalled();
    expect(auditRepo.save).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    jest.clearAllMocks();
    db = createDb();
  });

  describe('applies coupons and points', () => {
    it('validates the coupon and the balance, updates total_discount / grand_total and deducts the points in one transaction', async () => {
      const result = await service.applyLoyalty(
        120,
        {
          loyalty_customer_id: 5,
          coupon_code: 'WELCOME10',
          points_to_redeem: 500,
        },
        MERCHANT_ID,
        actor,
      );

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      // Recibo, cliente de lealtad y cupón bloqueados FOR UPDATE.
      expect(receiptRepo.findOne).toHaveBeenCalledWith({
        where: { id: 120 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(loyaltyCustomerRepo.findOne).toHaveBeenCalledWith({
        where: { id: 5, is_active: true },
        lock: { mode: 'pessimistic_write' },
      });
      expect(couponRepo.findOne).toHaveBeenCalledWith({
        where: { code: 'WELCOME10', is_active: true },
        lock: { mode: 'pessimistic_write' },
      });
      expect(lockQb.andWhere).toHaveBeenCalledWith('l.status = :status', {
        status: LoyaltyPointsLockStatus.RESERVED,
      });

      // 10.00 del cupón + 500 puntos a 100 pts/unidad = 15.00 de descuento.
      expect(receiptRepo.update).toHaveBeenNthCalledWith(
        1,
        { id: 120 },
        { loyalty_discount: 15 },
      );
      expect(receiptRepo.update).toHaveBeenLastCalledWith(120, {
        subtotal: 100,
        total_tax: 19,
        total_discount: 15,
        grand_total: 104,
      });

      // Ledger del cliente: saldo y asiento REDEMPTION ligado a la orden del recibo.
      expect(loyaltyCustomerRepo.update).toHaveBeenCalledWith(
        { id: 5 },
        { currentPoints: 700 },
      );
      expect(ledgerRepo.create).toHaveBeenCalledWith({
        points: -500,
        source: LoyaltyPointsSource.REDEMPTION,
        description: 'Points redeemed on receipt INV-000120',
        loyaltyCustomerId: 5,
        orderId: 88,
        is_active: true,
      });
      expect(couponRepo.update).toHaveBeenCalledWith(
        { id: 3 },
        expect.objectContaining({
          status: LoyaltyCouponStatus.REDEEMED,
          orderId: 88,
          redeemedAt: expect.any(Date),
        }),
      );

      expect(auditRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          receipt_id: 120,
          action: ReceiptAuditAction.LOYALTY_APPLIED,
          user_id: 7,
          role: 'merchant_user',
          previous_values: {
            subtotal: 100,
            total_tax: 19,
            total_discount: 0,
            grand_total: 119,
          },
          new_values: {
            subtotal: 100,
            total_tax: 19,
            total_discount: 15,
            grand_total: 104,
          },
          metadata: expect.objectContaining({
            coupon_code: 'WELCOME10',
            coupon_discount: 10,
            points_redeemed: 500,
            points_discount: 5,
            points_balance_before: 1200,
            points_balance_after: 700,
            ledger_transaction_id: 41,
          }),
        }),
      );

      expect(result).toEqual({
        statusCode: 200,
        message: 'Loyalty rewards applied successfully',
        data: {
          receipt_id: 120,
          invoice_number: 'INV-000120',
          loyalty_customer_id: 5,
          currency: 'USD',
          subtotal: 100,
          total_tax: 19,
          total_discount: 15,
          loyalty_discount: 15,
          grand_total: 104,
          previous_total_discount: 0,
          previous_grand_total: 119,
          discount_applied: 15,
          coupon: {
            id: 3,
            code: 'WELCOME10',
            discount_value: 10,
            discount_applied: 10,
          },
          points: {
            points_redeemed: 500,
            discount_applied: 5,
            balance_before: 1200,
            balance_after: 700,
            available_after: 700,
            ledger_transaction_id: 41,
          },
        },
      });
    });

    it('applies only a coupon without touching the points ledger', async () => {
      const result = await service.applyLoyalty(
        120,
        { loyalty_customer_id: 5, coupon_code: ' WELCOME10 ' },
        MERCHANT_ID,
        actor,
      );

      expect(result.data).toMatchObject({
        total_discount: 10,
        grand_total: 109,
        points: null,
      });
      expect(lockRepo.createQueryBuilder).not.toHaveBeenCalled();
      expect(loyaltyCustomerRepo.update).not.toHaveBeenCalled();
      expect(ledgerRepo.save).not.toHaveBeenCalled();
      expect(couponRepo.update).toHaveBeenCalledTimes(1);
    });

    it('redeems only points, keeping item discounts and earlier loyalty discounts', async () => {
      db.items = [{ id: 1, subtotal: '100.00', discount_amount: '4.00' }];
      Object.assign(db.receipt as object, {
        loyalty_discount: '2.00',
        total_discount: '6.00',
        grand_total: '113.00',
      });

      const result = await service.applyLoyalty(
        120,
        { loyalty_customer_id: 5, points_to_redeem: 1000 },
        MERCHANT_ID,
        actor,
      );

      expect(result.data).toMatchObject({
        total_discount: 16,
        loyalty_discount: 12,
        grand_total: 103,
        previous_grand_total: 113,
        discount_applied: 10,
        coupon: null,
      });
      expect(couponRepo.findOne).not.toHaveBeenCalled();
      expect(couponRepo.update).not.toHaveBeenCalled();
    });

    it('caps a coupon worth more than the receipt at its balance (grand_total 0)', async () => {
      db.coupons.get('WELCOME10')!.discountValue = '500.00';

      const result = await service.applyLoyalty(
        120,
        { loyalty_customer_id: 5, coupon_code: 'WELCOME10' },
        MERCHANT_ID,
      );

      expect(result.data).toMatchObject({
        total_discount: 119,
        grand_total: 0,
        coupon: { discount_value: 500, discount_applied: 119 },
      });
    });

    it('accepts a receipt explicitly assigned to the loyalty customer', async () => {
      db.order = { id: 88, customer_id: 99 };
      Object.assign(db.receipt as object, { customer_id: 30 });

      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, points_to_redeem: 100 },
          MERCHANT_ID,
        ),
      ).resolves.toMatchObject({ statusCode: 200 });
    });
  });

  describe('point balance validation', () => {
    it('answers 400 "Insufficient loyalty points balance" and writes nothing', async () => {
      db.loyaltyCustomers.get(5)!.currentPoints = 300;

      const attempt = service.applyLoyalty(
        120,
        {
          loyalty_customer_id: 5,
          coupon_code: 'WELCOME10',
          points_to_redeem: 500,
        },
        MERCHANT_ID,
      );

      await expect(attempt).rejects.toThrow(BadRequestException);
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, points_to_redeem: 500 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(
        `${INSUFFICIENT_POINTS_MESSAGE}: 300 points available, 500 requested`,
      );
      expectNothingWritten();
    });

    it('does not spend points reserved by an active POS lock', async () => {
      db.loyaltyCustomers.get(5)!.currentPoints = 600;
      db.reservedPoints = 200;

      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, points_to_redeem: 500 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(INSUFFICIENT_POINTS_MESSAGE);
      expectNothingWritten();
    });

    it('enforces the program minimum and the exchange rate', async () => {
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, points_to_redeem: 50 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow('At least 100 loyalty points must be redeemed at once');

      db.programs.get(2)!.redeem_points_per_currency = '0.00';
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, points_to_redeem: 500 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(
        'Loyalty program redemption exchange rate is not configured',
      );
      expectNothingWritten();
    });

    it('rejects points worth more than the receipt balance', async () => {
      db.loyaltyCustomers.get(5)!.currentPoints = 50_000;

      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, points_to_redeem: 20_000 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow('at most 11900 points can be redeemed on this receipt');
      expectNothingWritten();
    });
  });

  describe('coupon validation', () => {
    it('answers 404 for an unknown code or a coupon of another merchant', async () => {
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, coupon_code: 'NOPE' },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(new NotFoundException('Coupon NOPE not found'));

      db.coupons.set('OTHER', {
        ...db.coupons.get('WELCOME10')!,
        id: 9,
        code: 'OTHER',
        loyaltyCustomerId: 8,
      });
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, coupon_code: 'OTHER' },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(NotFoundException);
      expectNothingWritten();
    });

    it('answers 400 for a coupon of another loyalty customer of the merchant', async () => {
      db.coupons.get('WELCOME10')!.loyaltyCustomerId = 6;

      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, coupon_code: 'WELCOME10' },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(
        'Coupon WELCOME10 does not belong to this loyalty customer',
      );
      expectNothingWritten();
    });

    it('answers 400 for redeemed or expired coupons', async () => {
      db.coupons.get('WELCOME10')!.status = LoyaltyCouponStatus.REDEEMED;
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, coupon_code: 'WELCOME10' },
          MERCHANT_ID,
        ),
      ).rejects.toThrow('Coupon WELCOME10 is REDEEMED and cannot be applied');

      db.coupons.get('WELCOME10')!.status = LoyaltyCouponStatus.ACTIVE;
      db.coupons.get('WELCOME10')!.expiresAt = new Date('2020-01-01T00:00:00Z');
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, coupon_code: 'WELCOME10' },
          MERCHANT_ID,
        ),
      ).rejects.toThrow('Coupon WELCOME10 expired on');
      expectNothingWritten();
    });
  });

  describe('receipt and loyalty customer validation', () => {
    it('answers 404 / 403 for missing receipts, receipts of other merchants and locked receipts', async () => {
      db.receipt = null;
      await expect(
        service.applyLoyalty(
          404,
          { loyalty_customer_id: 5, points_to_redeem: 100 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(new NotFoundException('Receipt not found'));

      db = createDb();
      Object.assign(db.receipt as object, { merchant_id: 2 });
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, points_to_redeem: 100 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(ForbiddenException);

      db = createDb();
      Object.assign(db.receipt as object, { is_locked: true });
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, points_to_redeem: 100 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(LOCK_MESSAGE);
      expectNothingWritten();
    });

    it('answers 404 for an unknown loyalty customer or one of another merchant', async () => {
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 77, points_to_redeem: 100 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(new NotFoundException('Loyalty Customer not found'));
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 8, points_to_redeem: 100 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(NotFoundException);
      expectNothingWritten();
    });

    it('answers 400 when the loyalty customer is not the receipt customer', async () => {
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 6, points_to_redeem: 100 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow('Receipt customer does not match loyalty customer');
      expectNothingWritten();
    });

    it('requires a coupon or points before opening the transaction', async () => {
      for (const dto of [
        { loyalty_customer_id: 5 },
        { loyalty_customer_id: 5, coupon_code: '  ', points_to_redeem: 0 },
      ]) {
        await expect(
          service.applyLoyalty(120, dto, MERCHANT_ID),
        ).rejects.toThrow(
          'Provide a coupon_code and/or points_to_redeem greater than 0',
        );
      }
      await expect(
        service.applyLoyalty(
          0,
          { loyalty_customer_id: 5, points_to_redeem: 100 },
          MERCHANT_ID,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.applyLoyalty(
          120,
          { loyalty_customer_id: 5, points_to_redeem: 100 },
          0,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });
  });

  it('propagates a failure of a later step so the whole transaction rolls back', async () => {
    ledgerRepo.save.mockRejectedValueOnce(new Error('ledger down'));

    await expect(
      service.applyLoyalty(
        120,
        {
          loyalty_customer_id: 5,
          coupon_code: 'WELCOME10',
          points_to_redeem: 500,
        },
        MERCHANT_ID,
      ),
    ).rejects.toThrow('ledger down');
    // Todo pasó por el manager de la única transacción: TypeORM la revierte entera.
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(couponRepo.update).not.toHaveBeenCalled();
    expect(auditRepo.save).not.toHaveBeenCalled();
  });
});
