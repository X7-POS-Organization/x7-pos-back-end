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
import { DataSource, In, Repository } from 'typeorm';

import { Receipt } from '../receipts/entities/receipt.entity';
import { ReceiptType } from '../receipts/constants/receipt-type.enum';
import { ReceiptAuditLog } from '../receipts/audit/entities/receipt-audit-log.entity';
import { ReceiptAuditAction } from '../receipts/audit/receipt-audit-action.enum';
import { ReceiptAdjustmentNote } from '../receipt-adjustments/entities/receipt-adjustment-note.entity';
import { AdjustmentNoteType } from '../receipt-adjustments/constants/adjustment-note-type.enum';
import { AdjustmentReasonCode } from '../receipt-adjustments/constants/adjustment-reason-code.enum';
import { Order } from 'src/restaurant-operations/pos/orders/entities/order.entity';
import { Customer } from 'src/core/business-partners/customers/entities/customer.entity';
import { Supplier } from 'src/core/business-partners/suppliers/entities/supplier.entity';
import { Merchant } from 'src/platform-saas/merchants/entities/merchant.entity';
import { Company } from 'src/platform-saas/companies/entities/company.entity';

import { BillingPartnerSyncService } from './billing-partner-sync.service';
import { BillingPartnerAccountService } from './billing-partner-account.service';
import { EFFECTIVE_CUSTOMER_SQL } from './billing-partner-sync.util';
import {
  PartnerLinkSource,
  PartnerSyncScope,
} from './constants/partner-sync.enums';

const LOCK_MESSAGE = 'Receipt is fiscally locked and cannot be modified.';
const MERCHANT_ID = 1;
const COMPANY_ID = 1;
const actor = { id: 7, role: 'merchant_admin' };

/** QueryBuilder encadenable: cada método devuelve el mismo objeto y registra la llamada. */
function createQb(rawMany: unknown[] = []): any {
  const qb: any = {};
  for (const method of [
    'innerJoin',
    'leftJoin',
    'where',
    'andWhere',
    'select',
    'addSelect',
    'orderBy',
    'addOrderBy',
  ]) {
    qb[method] = jest.fn().mockReturnValue(qb);
  }
  qb.getRawMany = jest.fn().mockResolvedValue(rawMany);
  return qb;
}

const conditionsOf = (qb: any): string[] =>
  [...qb.where.mock.calls, ...qb.andWhere.mock.calls].map((call: unknown[]) =>
    String(call[0]),
  );

const baseReceipt = (overrides: Partial<Receipt> = {}): Receipt =>
  ({
    id: 120,
    merchant_id: MERCHANT_ID,
    order_id: 88,
    invoice_number: 'INV-000120',
    type: ReceiptType.INVOICE,
    currency: 'USD',
    subtotal: '220.00',
    total_tax: '41.80',
    total_discount: '11.30',
    grand_total: '250.50',
    is_active: true,
    is_locked: false,
    customer_id: null,
    supplier_id: 3,
    company_id: null,
    ...overrides,
  }) as unknown as Receipt;

const customer = (overrides: Partial<Customer> = {}): Customer =>
  ({
    id: 12,
    name: 'Inversiones Pacifico SpA',
    email: 'billing@pacifico.cl',
    document_id: '77.890.123-4',
    merchantId: MERCHANT_ID,
    companyId: COMPANY_ID,
    ...overrides,
  }) as unknown as Customer;

const company = (overrides: Partial<Company> = {}): Company =>
  ({
    id: COMPANY_ID,
    name: 'Acme Corp',
    legal_name: 'Acme Corporation LLC',
    tax_id: '12-3456789',
    ...overrides,
  }) as unknown as Company;

const statementRow = (overrides: Record<string, unknown> = {}) => ({
  id: 120,
  invoice_number: 'INV-000120',
  type: ReceiptType.INVOICE,
  merchant_id: MERCHANT_ID,
  order_id: 88,
  order_number: 'ORD-0088',
  company_id: COMPANY_ID,
  link_source: PartnerLinkSource.RECEIPT,
  currency: 'usd',
  is_locked: true,
  created_at: new Date('2026-11-20T15:00:00Z'),
  subtotal: '220.00',
  total_tax: '41.80',
  total_discount: '11.30',
  grand_total: '250.50',
  order_paid_total: '150.40',
  order_balance_due: '100.10',
  ...overrides,
});

const note = (overrides: Record<string, unknown> = {}): ReceiptAdjustmentNote =>
  ({
    id: 3,
    receipt_id: 120,
    merchant_id: MERCHANT_ID,
    note_type: AdjustmentNoteType.CREDIT_NOTE,
    note_number: 'CN-000003',
    original_invoice_number: 'INV-000120',
    adjustment_amount: '20.00',
    resulting_net_amount: '230.50',
    currency: 'USD',
    reason_code: AdjustmentReasonCode.PARTIAL_RETURN,
    created_at: new Date('2026-11-22T10:00:00Z'),
    ...overrides,
  }) as unknown as ReceiptAdjustmentNote;

describe('BillingPartnerAccountService (Historia 11 — assign-partner y estado de cuenta)', () => {
  // Repositorios de BillingPartnerSyncService (real: valida cliente, compañía y alcance).
  const receiptRepo = { findOne: jest.fn(), createQueryBuilder: jest.fn() };
  const customerRepo = { findOne: jest.fn() };
  const merchantRepo = { findOne: jest.fn() };
  const companyRepo = { findOne: jest.fn() };
  const noteRepo = { find: jest.fn() };

  // Transacción de assign-partner.
  const txReceiptRepo = { findOne: jest.fn(), update: jest.fn() };
  const txAuditRepo = { save: jest.fn((row: object) => Promise.resolve(row)) };
  const manager = {
    getRepository: jest.fn((entity: unknown) => {
      if (entity === Receipt) return txReceiptRepo;
      if (entity === ReceiptAuditLog) return txAuditRepo;
      throw new Error('unexpected repository');
    }),
  };
  const dataSource = {
    transaction: jest.fn((work: (m: typeof manager) => unknown) =>
      Promise.resolve(work(manager)),
    ),
  };

  const partnerSync = new BillingPartnerSyncService(
    receiptRepo as unknown as Repository<Receipt>,
    {} as Repository<Order>,
    customerRepo as unknown as Repository<Customer>,
    {} as Repository<Supplier>,
    merchantRepo as unknown as Repository<Merchant>,
  );
  const service = new BillingPartnerAccountService(
    dataSource as unknown as DataSource,
    partnerSync,
    receiptRepo as unknown as Repository<Receipt>,
    companyRepo as unknown as Repository<Company>,
    noteRepo as unknown as Repository<ReceiptAdjustmentNote>,
  );

  /** Merchants: 1 y 2 son de la compañía 1; 9 es de otra compañía. */
  const merchants: Record<number, { id: number; companyId: number }> = {
    1: { id: 1, companyId: COMPANY_ID },
    2: { id: 2, companyId: COMPANY_ID },
    9: { id: 9, companyId: 5 },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    merchantRepo.findOne.mockImplementation(
      ({ where }: { where: { id: number } }) =>
        Promise.resolve(merchants[where.id] ?? null),
    );
    receiptRepo.findOne.mockResolvedValue(baseReceipt());
    txReceiptRepo.findOne.mockResolvedValue(baseReceipt());
    txReceiptRepo.update.mockResolvedValue({ affected: 1 });
    companyRepo.findOne.mockResolvedValue(company());
    customerRepo.findOne.mockResolvedValue(customer());
    noteRepo.find.mockResolvedValue([]);
  });

  describe('assignPartner — PATCH /api/v1/billing/receipts/:id/assign-partner', () => {
    const dto = { customer_id: 12, company_id: COMPANY_ID };

    it('links the receipt to the authorized customer and company profile', async () => {
      const result = await service.assignPartner(120, dto, MERCHANT_ID, actor);

      expect(companyRepo.findOne).toHaveBeenCalledWith({
        where: { id: COMPANY_ID },
      });
      expect(customerRepo.findOne).toHaveBeenCalledWith({
        where: { id: 12 },
      });
      // Se escribe dentro de una transacción con la fila del recibo bloqueada.
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(txReceiptRepo.findOne).toHaveBeenCalledWith({
        where: { id: 120 },
        lock: { mode: 'pessimistic_write' },
      });
      // Un recibo apunta a un solo socio: el proveedor enlazado se limpia.
      expect(txReceiptRepo.update).toHaveBeenCalledWith(
        { id: 120 },
        { customer_id: 12, supplier_id: null, company_id: COMPANY_ID },
      );
      expect(result.statusCode).toBe(200);
      expect(result.data).toEqual({
        receipt_id: 120,
        invoice_number: 'INV-000120',
        type: ReceiptType.INVOICE,
        merchant_id: MERCHANT_ID,
        order_id: 88,
        grand_total: 250.5,
        currency: 'USD',
        customer_id: 12,
        company_id: COMPANY_ID,
        customer: {
          id: 12,
          name: 'Inversiones Pacifico SpA',
          tax_id: '77.890.123-4',
          email: 'billing@pacifico.cl',
          company_id: COMPANY_ID,
          merchant_id: MERCHANT_ID,
        },
        company: {
          id: COMPANY_ID,
          name: 'Acme Corp',
          legal_name: 'Acme Corporation LLC',
          tax_id: '12-3456789',
        },
      });
    });

    it('records PARTNER_ASSIGNED in the receipt audit trail with the previous link', async () => {
      await service.assignPartner(120, dto, MERCHANT_ID, actor);

      expect(txAuditRepo.save).toHaveBeenCalledTimes(1);
      const entry = txAuditRepo.save.mock.calls[0][0] as Record<
        string,
        unknown
      >;
      expect(entry).toMatchObject({
        receipt_id: 120,
        merchant_id: MERCHANT_ID,
        action: ReceiptAuditAction.PARTNER_ASSIGNED,
        user_id: 7,
        role: 'merchant_admin',
        previous_values: {
          subtotal: 220,
          total_tax: 41.8,
          total_discount: 11.3,
          grand_total: 250.5,
        },
        metadata: {
          customer_id: 12,
          company_id: COMPANY_ID,
          previous_customer_id: null,
          previous_supplier_id: 3,
          previous_company_id: null,
        },
      });
      expect(entry.new_values).toEqual(entry.previous_values);
    });

    it('accepts a customer registered in another branch of the same company', async () => {
      customerRepo.findOne.mockResolvedValue(
        customer({ merchantId: 2, companyId: null as unknown as number }),
      );

      await expect(
        service.assignPartner(120, dto, MERCHANT_ID, actor),
      ).resolves.toMatchObject({ statusCode: 200 });
    });

    it('answers 404 when the receipt does not exist', async () => {
      receiptRepo.findOne.mockResolvedValue(null);

      await expect(
        service.assignPartner(404, dto, MERCHANT_ID, actor),
      ).rejects.toThrow(NotFoundException);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('answers 404 and saves nothing when the customer does not exist', async () => {
      customerRepo.findOne.mockResolvedValue(null);

      await expect(
        service.assignPartner(120, dto, MERCHANT_ID, actor),
      ).rejects.toThrow(new NotFoundException('Customer with ID 12 not found'));
      expect(txReceiptRepo.update).not.toHaveBeenCalled();
    });

    it('answers 404 and saves nothing when the company does not exist', async () => {
      companyRepo.findOne.mockResolvedValue(null);

      await expect(
        service.assignPartner(
          120,
          { ...dto, company_id: 77 },
          MERCHANT_ID,
          actor,
        ),
      ).rejects.toThrow(new NotFoundException('Company with ID 77 not found'));
      expect(customerRepo.findOne).not.toHaveBeenCalled();
      expect(txReceiptRepo.update).not.toHaveBeenCalled();
    });

    it('answers 403 when the company is not the company of the receipt merchant', async () => {
      companyRepo.findOne.mockResolvedValue(company({ id: 5 }));

      await expect(
        service.assignPartner(120, { ...dto, company_id: 5 }, MERCHANT_ID),
      ).rejects.toThrow(ForbiddenException);
      expect(txReceiptRepo.update).not.toHaveBeenCalled();
    });

    it('answers 403 when the customer belongs to another company', async () => {
      customerRepo.findOne.mockResolvedValue(
        customer({ merchantId: 9, companyId: 5 }),
      );

      await expect(
        service.assignPartner(120, dto, MERCHANT_ID),
      ).rejects.toThrow(
        'Customer does not belong to the same company as the receipt',
      );
      expect(txReceiptRepo.update).not.toHaveBeenCalled();
    });

    it('answers 403 for a receipt of another merchant', async () => {
      receiptRepo.findOne.mockResolvedValue(baseReceipt({ merchant_id: 2 }));

      await expect(
        service.assignPartner(120, dto, MERCHANT_ID),
      ).rejects.toThrow('Receipt does not belong to your merchant');
    });

    it('keeps fiscally locked or inactive receipts immutable (403)', async () => {
      receiptRepo.findOne.mockResolvedValue(baseReceipt({ is_locked: true }));
      await expect(
        service.assignPartner(120, dto, MERCHANT_ID),
      ).rejects.toThrow(LOCK_MESSAGE);

      receiptRepo.findOne.mockResolvedValue(baseReceipt({ is_active: false }));
      await expect(
        service.assignPartner(120, dto, MERCHANT_ID),
      ).rejects.toThrow(LOCK_MESSAGE);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('re-checks the lock inside the transaction (receipt locked concurrently)', async () => {
      txReceiptRepo.findOne.mockResolvedValue(baseReceipt({ is_locked: true }));

      await expect(
        service.assignPartner(120, dto, MERCHANT_ID),
      ).rejects.toThrow(LOCK_MESSAGE);
      expect(txReceiptRepo.update).not.toHaveBeenCalled();
      expect(txAuditRepo.save).not.toHaveBeenCalled();
    });

    it('rejects invalid ids and users without merchant', async () => {
      await expect(service.assignPartner(0, dto, MERCHANT_ID)).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.assignPartner(120, dto, 0)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('getStatement — GET /api/v1/billing/partners/:customer_id/statement', () => {
    it('returns every invoice of the customer with its notes and payment amounts', async () => {
      const qb = createQb([
        statementRow(),
        // Mismo pedido: recibo y factura. Lo pagado de la orden cuenta una sola vez.
        statementRow({
          id: 121,
          invoice_number: 'INV-000121',
          type: ReceiptType.RECEIPT,
          link_source: PartnerLinkSource.ORDER,
          company_id: null,
          is_locked: false,
          grand_total: '250.50',
        }),
        statementRow({
          id: 130,
          invoice_number: 'INV-000130',
          order_id: 95,
          order_number: 'ORD-0095',
          grand_total: '100.00',
          subtotal: '100.00',
          total_tax: '0.00',
          total_discount: '0.00',
          order_paid_total: '100.00',
          order_balance_due: '-5.00',
        }),
      ]);
      receiptRepo.createQueryBuilder.mockReturnValue(qb);
      noteRepo.find.mockResolvedValue([
        note(),
        note({
          id: 4,
          receipt_id: 130,
          note_type: AdjustmentNoteType.DEBIT_NOTE,
          note_number: 'DN-000004',
          original_invoice_number: 'INV-000130',
          adjustment_amount: '5.25',
          resulting_net_amount: '105.25',
        }),
      ]);

      const result = await service.getStatement(12, MERCHANT_ID);

      // Filtrado por el cliente efectivo del recibo y por el merchant de la sesión.
      expect(qb.andWhere).toHaveBeenCalledWith(
        `(${EFFECTIVE_CUSTOMER_SQL}) = :statementCustomerId`,
        { statementCustomerId: 12 },
      );
      expect(conditionsOf(qb)).toContain('r.merchant_id = :merchantId');
      expect(conditionsOf(qb)).toContain('r.is_active = :isActive');
      expect(qb.orderBy).toHaveBeenCalledWith('r.created_at', 'ASC');
      expect(noteRepo.find).toHaveBeenCalledWith({
        where: { receipt_id: In([120, 121, 130]) },
        order: { created_at: 'ASC', id: 'ASC' },
      });

      const { data } = result;
      expect(result.statusCode).toBe(200);
      expect(data.customer).toMatchObject({ id: 12, company_id: COMPANY_ID });
      expect(data.scope).toBe(PartnerSyncScope.MERCHANT);
      expect(data.currency).toBe('USD');
      expect(data.invoices.map((i) => i.receipt_id)).toEqual([120, 121, 130]);
      expect(data.invoices[0]).toEqual({
        receipt_id: 120,
        invoice_number: 'INV-000120',
        type: ReceiptType.INVOICE,
        merchant_id: MERCHANT_ID,
        order_id: 88,
        order_number: 'ORD-0088',
        company_id: COMPANY_ID,
        link_source: PartnerLinkSource.RECEIPT,
        currency: 'USD',
        is_locked: true,
        created_at: new Date('2026-11-20T15:00:00Z'),
        subtotal: 220,
        total_tax: 41.8,
        total_discount: 11.3,
        grand_total: 250.5,
        credited_total: 20,
        debited_total: 0,
        net_total: 230.5,
        paid_amount: 150.4,
        balance_due: 100.1,
      });
      expect(data.invoices[2]).toMatchObject({
        debited_total: 5.25,
        net_total: 105.25,
        paid_amount: 100,
        balance_due: 0,
      });
      expect(data.adjustment_notes).toHaveLength(2);
      expect(data.adjustment_notes[0]).toMatchObject({
        note_number: 'CN-000003',
        adjustment_amount: 20,
        signed_amount: -20,
      });
      expect(data.adjustment_notes[1]).toMatchObject({
        note_number: 'DN-000004',
        signed_amount: 5.25,
      });
      expect(data.summary).toEqual({
        invoices_count: 3,
        adjustment_notes_count: 2,
        total_invoiced: 601,
        total_credits: 20,
        total_debits: 5.25,
        net_billed: 586.25,
        // Órdenes 88 y 95, una vez cada una.
        total_paid: 250.4,
        outstanding_balance: 100.1,
      });
    });

    it('applies the date range over the receipt created_at', async () => {
      const qb = createQb([]);
      receiptRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getStatement(12, MERCHANT_ID, {
        dateFrom: '2026-11-01',
        dateTo: '2026-11-30',
      });

      expect(qb.andWhere).toHaveBeenCalledWith(
        'r.created_at >= CAST(:dateFrom AS date)',
        { dateFrom: '2026-11-01' },
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        'r.created_at < CAST(:dateTo AS date) + 1',
        { dateTo: '2026-11-30' },
      );
      expect(result.data).toMatchObject({
        date_from: '2026-11-01',
        date_to: '2026-11-30',
      });
    });

    it('returns an empty statement without querying notes when there are no invoices', async () => {
      receiptRepo.createQueryBuilder.mockReturnValue(createQb([]));

      const result = await service.getStatement(12, MERCHANT_ID);

      expect(noteRepo.find).not.toHaveBeenCalled();
      expect(result.data.invoices).toEqual([]);
      expect(result.data.summary).toEqual({
        invoices_count: 0,
        adjustment_notes_count: 0,
        total_invoiced: 0,
        total_credits: 0,
        total_debits: 0,
        net_billed: 0,
        total_paid: 0,
        outstanding_balance: 0,
      });
    });

    it('covers every branch of the company with scope=company', async () => {
      const qb = createQb([]);
      receiptRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getStatement(12, MERCHANT_ID, {
        scope: PartnerSyncScope.COMPANY,
      });

      expect(qb.innerJoin).toHaveBeenCalledWith(
        Merchant,
        'm',
        'm.id = r.merchant_id',
      );
      expect(qb.andWhere).toHaveBeenCalledWith('m.companyId = :companyId', {
        companyId: COMPANY_ID,
      });
      expect(result.data.scope).toBe(PartnerSyncScope.COMPANY);
    });

    it('answers 404 when the customer does not exist', async () => {
      customerRepo.findOne.mockResolvedValue(null);

      await expect(service.getStatement(99, MERCHANT_ID)).rejects.toThrow(
        new NotFoundException('Customer with ID 99 not found'),
      );
      expect(receiptRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('answers 403 for a customer of another company', async () => {
      customerRepo.findOne.mockResolvedValue(
        customer({ merchantId: 9, companyId: 5 }),
      );

      await expect(service.getStatement(12, MERCHANT_ID)).rejects.toThrow(
        ForbiddenException,
      );
      expect(receiptRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('rejects invalid ids, inverted ranges and users without merchant', async () => {
      await expect(service.getStatement(0, MERCHANT_ID)).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.getStatement(12, MERCHANT_ID, {
          dateFrom: '2026-12-01',
          dateTo: '2026-11-01',
        }),
      ).rejects.toThrow('dateFrom must be on or before dateTo');
      await expect(service.getStatement(12, 0)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });
});
