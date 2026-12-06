import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';

import { Receipt } from '../receipts/entities/receipt.entity';
import { ReceiptType } from '../receipts/constants/receipt-type.enum';
import { assertReceiptMutable } from '../receipts/utils/fiscal-lock.util';
import { centsToNumber, toCents } from '../receipts/utils/receipt-money.util';
import { ReceiptAuditLog } from '../receipts/audit/entities/receipt-audit-log.entity';
import { ReceiptAuditAction } from '../receipts/audit/receipt-audit-action.enum';
import {
  ReceiptActor,
  buildReceiptAuditEntry,
  snapshotTotals,
} from '../receipts/audit/receipt-audit.util';
import { ReceiptAdjustmentNote } from '../receipt-adjustments/entities/receipt-adjustment-note.entity';
import {
  adjustmentTotals,
  signedAdjustment,
} from '../receipt-adjustments/receipt-adjustments.util';
import { Customer } from 'src/core/business-partners/customers/entities/customer.entity';
import { Company } from 'src/platform-saas/companies/entities/company.entity';

import { BillingPartnerSyncService } from './billing-partner-sync.service';
import {
  EFFECTIVE_CUSTOMER_SQL,
  LINK_SOURCE_SQL,
  toInt,
} from './billing-partner-sync.util';
import { PartnerLinkSource } from './constants/partner-sync.enums';
import { AssignReceiptPartnerDto } from './dto/assign-receipt-partner.dto';
import { PartnerStatementQueryDto } from './dto/partner-statement-query.dto';
import {
  AssignReceiptPartnerResponseDto,
  AssignedReceiptPartnerDto,
  PartnerCompanyProfileDto,
  PartnerCustomerProfileDto,
  PartnerStatementAdjustmentNoteDto,
  PartnerStatementInvoiceDto,
  PartnerStatementResponseDto,
} from './dto/partner-account-response.dto';

/** Fila cruda de un recibo del estado de cuenta. */
interface RawStatementRow {
  id: number | string;
  invoice_number: string | null;
  type: ReceiptType;
  merchant_id: number | string;
  order_id: number | string;
  order_number: string | null;
  company_id: number | string | null;
  link_source: PartnerLinkSource;
  currency: string | null;
  is_locked: boolean | null;
  created_at: Date;
  subtotal: string | number | null;
  total_tax: string | number | null;
  total_discount: string | number | null;
  grand_total: string | number | null;
  order_paid_total: string | number | null;
  order_balance_due: string | number | null;
}

/**
 * Historia 11 de Billing API — asignación de socio y estado de cuenta.
 *
 * - assignPartner: PATCH /api/v1/billing/receipts/:id/assign-partner enlaza el recibo con un
 *   cliente (customer_id) y su compañía (company_id) del directorio CORE de Business Partners.
 *   Ambos deben existir (404) y pertenecer a la compañía del merchant del recibo (403). El
 *   recibo debe ser del merchant de la sesión y editable: el bloqueo fiscal (Historia 11 de
 *   receipts) también rige aquí, igual que en el enlace de Partner sync. El enlace y el evento
 *   PARTNER_ASSIGNED del audit trail (Historia 6) se guardan en una sola transacción.
 * - getStatement: GET /api/v1/billing/partners/:customer_id/statement agrega todos los
 *   registros de facturación del cliente (recibos / facturas y sus notas de crédito / débito)
 *   con los importes facturados y pagados, filtrados por el cliente efectivo del recibo
 *   (enlace explícito o, sin enlace, el cliente de la orden; mismo criterio que Partner sync).
 */
@Injectable()
export class BillingPartnerAccountService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly partnerSync: BillingPartnerSyncService,
    @InjectRepository(Receipt)
    private readonly receiptRepo: Repository<Receipt>,
    @InjectRepository(Company)
    private readonly companyRepo: Repository<Company>,
    @InjectRepository(ReceiptAdjustmentNote)
    private readonly noteRepo: Repository<ReceiptAdjustmentNote>,
  ) {}

  // ---------------------------------------------------------------------------
  // PATCH /api/v1/billing/receipts/:id/assign-partner
  // ---------------------------------------------------------------------------

  async assignPartner(
    receiptId: number,
    dto: AssignReceiptPartnerDto,
    merchantId: number,
    actor?: ReceiptActor | null,
  ): Promise<AssignReceiptPartnerResponseDto> {
    this.assertMerchant(merchantId);
    if (!receiptId || receiptId <= 0) {
      throw new BadRequestException('Invalid receipt id');
    }

    const receipt = await this.receiptRepo.findOne({
      where: { id: receiptId },
    });
    if (!receipt) throw new NotFoundException('Receipt not found');
    if (receipt.merchant_id !== merchantId) {
      throw new ForbiddenException('Receipt does not belong to your merchant');
    }
    assertReceiptMutable(receipt);

    // Validación de existencia y alcance antes de guardar el enlace.
    const company = await this.companyRepo.findOne({
      where: { id: dto.company_id },
    });
    if (!company) {
      throw new NotFoundException(
        `Company with ID ${dto.company_id} not found`,
      );
    }
    const merchantCompanyId = await this.partnerSync.getCompanyId(
      receipt.merchant_id,
    );
    if (company.id !== merchantCompanyId) {
      throw new ForbiddenException(
        'Company does not belong to the merchant of the receipt',
      );
    }
    const customer = await this.partnerSync.assertCustomerInCompany(
      dto.customer_id,
      receipt.merchant_id,
      company.id,
    );

    const linked = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Receipt);
      // Fila bloqueada: un bloqueo fiscal concurrente no puede colarse entre la validación y
      // la escritura.
      const current = await repo.findOne({
        where: { id: receipt.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) throw new NotFoundException('Receipt not found');
      assertReceiptMutable(current);

      const link = {
        customer_id: customer.id,
        supplier_id: null,
        company_id: company.id,
      };
      await repo.update({ id: current.id }, link);

      const totals = snapshotTotals(current);
      await manager.getRepository(ReceiptAuditLog).save(
        buildReceiptAuditEntry({
          receipt: current,
          action: ReceiptAuditAction.PARTNER_ASSIGNED,
          actor,
          previous: totals,
          next: totals,
          metadata: {
            customer_id: customer.id,
            customer_name: customer.name,
            company_id: company.id,
            company_name: company.name,
            previous_customer_id: current.customer_id ?? null,
            previous_supplier_id: current.supplier_id ?? null,
            previous_company_id: current.company_id ?? null,
          },
        }) as ReceiptAuditLog,
      );

      return { ...current, ...link } as Receipt;
    });

    return {
      statusCode: 200,
      message: 'Receipt linked to customer and company successfully',
      data: this.toAssignedDto(linked, customer, company),
    };
  }

  // ---------------------------------------------------------------------------
  // GET /api/v1/billing/partners/:customer_id/statement
  // ---------------------------------------------------------------------------

  async getStatement(
    customerId: number,
    merchantId: number,
    query: PartnerStatementQueryDto = {},
  ): Promise<PartnerStatementResponseDto> {
    this.assertMerchant(merchantId);
    if (!customerId || customerId <= 0) {
      throw new BadRequestException('Invalid customer id');
    }
    const dateFrom = query.dateFrom || null;
    const dateTo = query.dateTo || null;
    if (dateFrom && dateTo && dateFrom > dateTo) {
      throw new BadRequestException('dateFrom must be on or before dateTo');
    }

    const ctx = await this.partnerSync.resolveScope(merchantId, query);
    const companyId =
      ctx.companyId ?? (await this.partnerSync.getCompanyId(merchantId));
    const customer = await this.partnerSync.assertCustomerInCompany(
      customerId,
      merchantId,
      companyId,
    );

    const qb = this.partnerSync
      .receiptsQuery(ctx)
      .andWhere(`(${EFFECTIVE_CUSTOMER_SQL}) = :statementCustomerId`, {
        statementCustomerId: customer.id,
      });
    if (dateFrom) {
      qb.andWhere('r.created_at >= CAST(:dateFrom AS date)', { dateFrom });
    }
    if (dateTo) {
      qb.andWhere('r.created_at < CAST(:dateTo AS date) + 1', { dateTo });
    }
    const rows = await qb
      .select('r.id', 'id')
      .addSelect('r.invoice_number', 'invoice_number')
      .addSelect('r.type', 'type')
      .addSelect('r.merchant_id', 'merchant_id')
      .addSelect('r.order_id', 'order_id')
      .addSelect('o.order_number', 'order_number')
      .addSelect('r.company_id', 'company_id')
      .addSelect(LINK_SOURCE_SQL, 'link_source')
      .addSelect('r.currency', 'currency')
      .addSelect('r.is_locked', 'is_locked')
      .addSelect('r.created_at', 'created_at')
      .addSelect('r.subtotal', 'subtotal')
      .addSelect('r.total_tax', 'total_tax')
      .addSelect('r.total_discount', 'total_discount')
      .addSelect('r.grand_total', 'grand_total')
      .addSelect('o.paid_total', 'order_paid_total')
      .addSelect('o.balance_due', 'order_balance_due')
      .orderBy('r.created_at', 'ASC')
      .addOrderBy('r.id', 'ASC')
      .getRawMany<RawStatementRow>();

    const receiptIds = rows.map((row) => toInt(row.id));
    const notes = receiptIds.length
      ? await this.noteRepo.find({
          where: { receipt_id: In(receiptIds) },
          order: { created_at: 'ASC', id: 'ASC' },
        })
      : [];
    const notesByReceipt = new Map<number, ReceiptAdjustmentNote[]>();
    for (const note of notes) {
      const list = notesByReceipt.get(note.receipt_id) ?? [];
      list.push(note);
      notesByReceipt.set(note.receipt_id, list);
    }

    let invoicedCents = 0n;
    let creditedCents = 0n;
    let debitedCents = 0n;
    // Lo pagado y lo pendiente son de la orden: una orden con recibo y factura cuenta una vez.
    const orders = new Map<number, { paid: bigint; due: bigint }>();
    const currencies = new Map<string, number>();

    const invoices: PartnerStatementInvoiceDto[] = rows.map((row) => {
      const receiptId = toInt(row.id);
      const orderId = toInt(row.order_id);
      const totals = adjustmentTotals(
        row.grand_total,
        notesByReceipt.get(receiptId) ?? [],
      );
      const paid = toCents(row.order_paid_total);
      const rawDue = toCents(row.order_balance_due);
      const due = rawDue > 0n ? rawDue : 0n;
      const currency = (row.currency || 'USD').toUpperCase();

      invoicedCents += totals.grandTotal;
      creditedCents += totals.credited;
      debitedCents += totals.debited;
      orders.set(orderId, { paid, due });
      currencies.set(currency, (currencies.get(currency) ?? 0) + 1);

      return {
        receipt_id: receiptId,
        invoice_number: row.invoice_number ?? null,
        type: row.type,
        merchant_id: toInt(row.merchant_id),
        order_id: orderId,
        order_number: row.order_number ?? null,
        company_id: row.company_id == null ? null : toInt(row.company_id),
        link_source: row.link_source,
        currency,
        is_locked: row.is_locked === true,
        created_at: row.created_at,
        subtotal: centsToNumber(toCents(row.subtotal)),
        total_tax: centsToNumber(toCents(row.total_tax)),
        total_discount: centsToNumber(toCents(row.total_discount)),
        grand_total: centsToNumber(totals.grandTotal),
        credited_total: centsToNumber(totals.credited),
        debited_total: centsToNumber(totals.debited),
        net_total: centsToNumber(totals.net),
        paid_amount: centsToNumber(paid),
        balance_due: centsToNumber(due),
      };
    });

    let paidCents = 0n;
    let dueCents = 0n;
    for (const order of orders.values()) {
      paidCents += order.paid;
      dueCents += order.due;
    }
    const currency =
      [...currencies.entries()].sort(
        ([codeA, a], [codeB, b]) => b - a || codeA.localeCompare(codeB),
      )[0]?.[0] ?? 'USD';

    return {
      statusCode: 200,
      message: 'Partner statement retrieved successfully',
      data: {
        customer: this.toCustomerDto(customer),
        scope: ctx.scope,
        date_from: dateFrom,
        date_to: dateTo,
        currency,
        summary: {
          invoices_count: invoices.length,
          adjustment_notes_count: notes.length,
          total_invoiced: centsToNumber(invoicedCents),
          total_credits: centsToNumber(creditedCents),
          total_debits: centsToNumber(debitedCents),
          net_billed: centsToNumber(
            invoicedCents - creditedCents + debitedCents,
          ),
          total_paid: centsToNumber(paidCents),
          outstanding_balance: centsToNumber(dueCents),
        },
        invoices,
        adjustment_notes: notes.map((note) => this.toNoteDto(note)),
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------------------

  private assertMerchant(merchantId: number): void {
    if (!merchantId) {
      throw new ForbiddenException('You must be associated with a merchant');
    }
  }

  private toCustomerDto(customer: Customer): PartnerCustomerProfileDto {
    return {
      id: customer.id,
      name: customer.name,
      tax_id: customer.document_id ?? null,
      email: customer.email ?? null,
      company_id: customer.companyId ?? null,
      merchant_id: customer.merchantId ?? null,
    };
  }

  private toCompanyDto(company: Company): PartnerCompanyProfileDto {
    return {
      id: company.id,
      name: company.name,
      legal_name: company.legal_name ?? null,
      tax_id: company.tax_id ?? null,
    };
  }

  private toAssignedDto(
    receipt: Receipt,
    customer: Customer,
    company: Company,
  ): AssignedReceiptPartnerDto {
    return {
      receipt_id: receipt.id,
      invoice_number: receipt.invoice_number ?? null,
      type: receipt.type,
      merchant_id: receipt.merchant_id,
      order_id: receipt.order_id,
      grand_total: centsToNumber(toCents(receipt.grand_total)),
      currency: receipt.currency,
      customer_id: customer.id,
      company_id: company.id,
      customer: this.toCustomerDto(customer),
      company: this.toCompanyDto(company),
    };
  }

  private toNoteDto(
    note: ReceiptAdjustmentNote,
  ): PartnerStatementAdjustmentNoteDto {
    return {
      id: note.id,
      receipt_id: note.receipt_id,
      note_type: note.note_type,
      note_number: note.note_number,
      original_invoice_number: note.original_invoice_number ?? null,
      adjustment_amount: centsToNumber(toCents(note.adjustment_amount)),
      signed_amount: signedAdjustment(note),
      resulting_net_amount: centsToNumber(toCents(note.resulting_net_amount)),
      currency: note.currency,
      reason_code: note.reason_code,
      created_at: note.created_at,
    };
  }
}
