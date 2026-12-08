import { ApiProperty } from '@nestjs/swagger';
import { SuccessResponse } from 'src/common/dtos/success-response.dto';

import { ReceiptType } from '../../receipts/constants/receipt-type.enum';
import { AdjustmentNoteType } from '../../receipt-adjustments/constants/adjustment-note-type.enum';
import { AdjustmentReasonCode } from '../../receipt-adjustments/constants/adjustment-reason-code.enum';
import {
  PartnerLinkSource,
  PartnerSyncScope,
} from '../constants/partner-sync.enums';

// ---------------------------------------------------------------------------
// PATCH /api/v1/billing/receipts/:id/assign-partner
// ---------------------------------------------------------------------------

/** Cliente del directorio CORE de Business Partners. */
export class PartnerCustomerProfileDto {
  @ApiProperty({ example: 12 })
  id: number;

  @ApiProperty({ example: 'Inversiones Pacifico SpA' })
  name: string;

  @ApiProperty({
    example: '77.890.123-4',
    nullable: true,
    description: 'customer.document_id',
  })
  tax_id: string | null;

  @ApiProperty({ example: 'billing@pacifico.cl', nullable: true })
  email: string | null;

  @ApiProperty({
    example: 1,
    nullable: true,
    description: 'Company the customer is associated with (corporate customer)',
  })
  company_id: number | null;

  @ApiProperty({
    example: 1,
    nullable: true,
    description: 'Merchant (branch) that registered the customer',
  })
  merchant_id: number | null;
}

/** Perfil de compañía enlazado al recibo. */
export class PartnerCompanyProfileDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ example: 'Acme Corp' })
  name: string;

  @ApiProperty({ example: 'Acme Corporation LLC', nullable: true })
  legal_name: string | null;

  @ApiProperty({ example: '12-3456789', nullable: true })
  tax_id: string | null;
}

export class AssignedReceiptPartnerDto {
  @ApiProperty({ example: 120 })
  receipt_id: number;

  @ApiProperty({ example: 'INV-000120', nullable: true })
  invoice_number: string | null;

  @ApiProperty({ enum: ReceiptType, example: ReceiptType.INVOICE })
  type: ReceiptType;

  @ApiProperty({ example: 1 })
  merchant_id: number;

  @ApiProperty({ example: 88 })
  order_id: number;

  @ApiProperty({ example: 250.5 })
  grand_total: number;

  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty({ example: 12, description: 'receipts.customer_id' })
  customer_id: number;

  @ApiProperty({ example: 1, description: 'receipts.company_id' })
  company_id: number;

  @ApiProperty({ type: () => PartnerCustomerProfileDto })
  customer: PartnerCustomerProfileDto;

  @ApiProperty({ type: () => PartnerCompanyProfileDto })
  company: PartnerCompanyProfileDto;
}

export class AssignReceiptPartnerResponseDto extends SuccessResponse {
  @ApiProperty({ type: () => AssignedReceiptPartnerDto })
  data: AssignedReceiptPartnerDto;
}

// ---------------------------------------------------------------------------
// GET /api/v1/billing/partners/:customer_id/statement
// ---------------------------------------------------------------------------

/** Una factura / recibo del cliente con sus notas y lo pagado de su orden. */
export class PartnerStatementInvoiceDto {
  @ApiProperty({ example: 120 })
  receipt_id: number;

  @ApiProperty({ example: 'INV-000120', nullable: true })
  invoice_number: string | null;

  @ApiProperty({ enum: ReceiptType, example: ReceiptType.INVOICE })
  type: ReceiptType;

  @ApiProperty({ example: 1, description: 'Merchant (branch) that issued it' })
  merchant_id: number;

  @ApiProperty({ example: 88 })
  order_id: number;

  @ApiProperty({ example: 'ORD-0088', nullable: true })
  order_number: string | null;

  @ApiProperty({
    example: 1,
    nullable: true,
    description: 'Company profile assigned with assign-partner',
  })
  company_id: number | null;

  @ApiProperty({
    enum: PartnerLinkSource,
    example: PartnerLinkSource.RECEIPT,
    description:
      'receipt = explicitly assigned to the customer; order = inherited from the order customer',
  })
  link_source: PartnerLinkSource;

  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty({ example: true })
  is_locked: boolean;

  @ApiProperty({ example: '2026-11-20T15:00:00.000Z' })
  created_at: Date;

  @ApiProperty({ example: 220 })
  subtotal: number;

  @ApiProperty({ example: 41.8 })
  total_tax: number;

  @ApiProperty({ example: 11.3 })
  total_discount: number;

  @ApiProperty({ example: 250.5, description: 'Invoice amount' })
  grand_total: number;

  @ApiProperty({ example: 20, description: 'Sum of its credit notes' })
  credited_total: number;

  @ApiProperty({ example: 0, description: 'Sum of its debit notes' })
  debited_total: number;

  @ApiProperty({
    example: 230.5,
    description: 'grand_total − credit notes + debit notes',
  })
  net_total: number;

  @ApiProperty({
    example: 150.4,
    description:
      'Payment amount: orders.paid_total of the order behind the receipt (shared by every receipt of that order)',
  })
  paid_amount: number;

  @ApiProperty({
    example: 100.1,
    description: 'orders.balance_due of the order behind the receipt (≥ 0)',
  })
  balance_due: number;
}

/** Nota de crédito / débito de una factura del cliente (Historia 7). */
export class PartnerStatementAdjustmentNoteDto {
  @ApiProperty({ example: 3 })
  id: number;

  @ApiProperty({ example: 120 })
  receipt_id: number;

  @ApiProperty({
    enum: AdjustmentNoteType,
    example: AdjustmentNoteType.CREDIT_NOTE,
  })
  note_type: AdjustmentNoteType;

  @ApiProperty({ example: 'CN-000003' })
  note_number: string;

  @ApiProperty({ example: 'INV-000120', nullable: true })
  original_invoice_number: string | null;

  @ApiProperty({ example: 20 })
  adjustment_amount: number;

  @ApiProperty({
    example: -20,
    description: 'Signed delta: negative for credit notes',
  })
  signed_amount: number;

  @ApiProperty({ example: 230.5 })
  resulting_net_amount: number;

  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty({
    enum: AdjustmentReasonCode,
    example: AdjustmentReasonCode.PARTIAL_RETURN,
  })
  reason_code: AdjustmentReasonCode;

  @ApiProperty({ example: '2026-11-22T10:00:00.000Z' })
  created_at: Date;
}

export class PartnerStatementSummaryDto {
  @ApiProperty({ example: 4, description: 'Invoices / receipts listed' })
  invoices_count: number;

  @ApiProperty({ example: 1 })
  adjustment_notes_count: number;

  @ApiProperty({ example: 1020.75, description: 'Σ grand_total' })
  total_invoiced: number;

  @ApiProperty({ example: 20, description: 'Σ credit notes' })
  total_credits: number;

  @ApiProperty({ example: 0, description: 'Σ debit notes' })
  total_debits: number;

  @ApiProperty({
    example: 1000.75,
    description: 'total_invoiced − total_credits + total_debits',
  })
  net_billed: number;

  @ApiProperty({
    example: 900.65,
    description:
      'Σ orders.paid_total of the distinct orders behind the invoices (an order with a receipt and an invoice counts once)',
  })
  total_paid: number;

  @ApiProperty({
    example: 100.1,
    description: 'Σ orders.balance_due (≥ 0) of those distinct orders',
  })
  outstanding_balance: number;
}

export class PartnerStatementDto {
  @ApiProperty({ type: () => PartnerCustomerProfileDto })
  customer: PartnerCustomerProfileDto;

  @ApiProperty({ enum: PartnerSyncScope, example: PartnerSyncScope.MERCHANT })
  scope: PartnerSyncScope;

  @ApiProperty({ example: '2026-11-01', nullable: true })
  date_from: string | null;

  @ApiProperty({ example: '2026-11-30', nullable: true })
  date_to: string | null;

  @ApiProperty({ example: 'USD', description: 'Most frequent currency' })
  currency: string;

  @ApiProperty({ type: () => PartnerStatementSummaryDto })
  summary: PartnerStatementSummaryDto;

  @ApiProperty({
    type: () => [PartnerStatementInvoiceDto],
    description: 'Chronological (created_at, id)',
  })
  invoices: PartnerStatementInvoiceDto[];

  @ApiProperty({
    type: () => [PartnerStatementAdjustmentNoteDto],
    description:
      'Credit / debit notes of the listed invoices, chronological (created_at, id)',
  })
  adjustment_notes: PartnerStatementAdjustmentNoteDto[];
}

export class PartnerStatementResponseDto extends SuccessResponse {
  @ApiProperty({ type: () => PartnerStatementDto })
  data: PartnerStatementDto;
}
