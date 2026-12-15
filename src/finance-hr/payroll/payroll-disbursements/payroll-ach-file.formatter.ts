import { createHash } from 'crypto';
import { buildCsv } from 'src/core/billing-transactions/billing-reports/lib/csv.util';
import {
  roundCurrency,
  toDateOnly,
} from '../payroll-time-sync/payroll-time-sync.calculator';
import { BankRoutingFormat } from './constants/bank-routing-format.enum';

export interface AchDisbursementEntryInput {
  payroll_entry_id: number;
  collaborator_id: number;
  employee_id: string | null;
  collaborator_name: string;
  base_pay: number;
  overtime_pay: number;
  double_overtime_pay: number;
  tips_amount: number;
  bonuses: number;
  deductions: number;
  gross_total: number;
  tax_total: number;
  net_total: number;
}

export interface AchFileGenerationInput {
  payrollRunId: number;
  companyId: number;
  companyName: string;
  companyTaxId: string | null;
  merchantId: number;
  merchantName: string;
  periodStart: Date | string;
  periodEnd: Date | string;
  currency: string;
  format: BankRoutingFormat;
  generatedAt: Date;
  entries: AchDisbursementEntryInput[];
}

export interface GeneratedAchFile {
  format: BankRoutingFormat;
  fileName: string;
  contentType: string;
  content: string;
  buffer: Buffer;
  checksumSha256: string;
  totalAmount: number;
  entryCount: number;
}

const DEFAULT_ODFI_ROUTING_8 = '02100002';
const DEFAULT_ODFI_CHECK_DIGIT = '1';
const DEFAULT_ROUTING_9 = `${DEFAULT_ODFI_ROUTING_8}${DEFAULT_ODFI_CHECK_DIGIT}`;
const NACHA_RECORD_LENGTH = 94;
const NACHA_BLOCK_SIZE = 10;
const CRLF = '\r\n';

/** Formats a UTC Date as YYYYMMDD. */
function formatYyyymmdd(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

/** Formats a UTC Date as YYMMDD. */
function formatYymmdd(date: Date): string {
  return formatYyyymmdd(date).slice(2);
}

/** Formats a UTC Date as HHMM. */
function formatHhmm(date: Date): string {
  const h = String(date.getUTCHours()).padStart(2, '0');
  const m = String(date.getUTCMinutes()).padStart(2, '0');
  return `${h}${m}`;
}

/** Strips non-ASCII/control chars and pads/truncates to fixed width (uppercase for NACHA). */
function nachaAlpha(value: string, length: number): string {
  const cleaned = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 .\-_/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return cleaned.slice(0, length).padEnd(length, ' ');
}

/** Keeps digits only and left-pads with zeroes (or takes rightmost digits on overflow). */
function nachaDigits(value: string | number, length: number): string {
  const digits = String(value).replace(/\D/g, '');
  if (digits.length > length) {
    return digits.slice(-length);
  }
  return digits.padStart(length, '0');
}

/** Escapes special characters for safe XML 1.0 text/attribute content. */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Derives a deterministic 10-char company identification from company tax_id or companyId. */
function resolveCompanyIdentification(
  companyTaxId: string | null,
  companyId: number,
): string {
  const taxDigits = (companyTaxId ?? '').replace(/\D/g, '');
  if (taxDigits.length >= 9) {
    return `1${taxDigits.slice(0, 9)}`;
  }
  return `1${nachaDigits(companyId, 9)}`;
}

/** Derives a safe employee account identifier reference for clearing house formatting. */
function resolveEmployeeAccountNumber(
  entry: AchDisbursementEntryInput,
): string {
  return `EMP${String(entry.collaborator_id).padStart(10, '0')}`;
}

function buildNachaContent(input: AchFileGenerationInput): string {
  const {
    payrollRunId,
    companyId,
    companyName,
    companyTaxId,
    merchantId,
    merchantName,
    generatedAt,
    entries,
  } = input;

  const companyIdent = resolveCompanyIdentification(companyTaxId, companyId);
  const creationDate = formatYymmdd(generatedAt);
  const creationTime = formatHhmm(generatedAt);
  const effectiveDate = formatYymmdd(generatedAt);

  const lines: string[] = [];

  // Record Type 1: File Header (94 chars)
  const fileHeader =
    '1' +
    '01' +
    ` ${DEFAULT_ROUTING_9}` +
    companyIdent +
    creationDate +
    creationTime +
    'A' +
    '094' +
    '10' +
    '1' +
    nachaAlpha('ACH CLEARING HOUSE', 23) +
    nachaAlpha(companyName, 23) +
    nachaAlpha(`PR${payrollRunId}`, 8);
  lines.push(fileHeader);

  // Record Type 5: Batch Header (PPD Payroll Credits Only, 94 chars)
  const batchHeader =
    '5' +
    '220' +
    nachaAlpha(companyName, 16) +
    nachaAlpha(`${merchantName} M${merchantId}`, 20) +
    companyIdent +
    'PPD' +
    nachaAlpha('PAYROLL', 10) +
    creationDate +
    effectiveDate +
    '   ' +
    '1' +
    DEFAULT_ODFI_ROUTING_8 +
    '0000001';
  lines.push(batchHeader);

  // Record Type 6: Entry Detail Records (94 chars each)
  let totalCreditCents = 0;
  let entryHashAcc = 0;
  const rdfiNumeric = Number(DEFAULT_ODFI_ROUTING_8);

  entries.forEach((entry, idx) => {
    const cents = Math.round(Number(entry.net_total) * 100);
    totalCreditCents += cents;
    entryHashAcc = (entryHashAcc + rdfiNumeric) % 10_000_000_000;

    const individualId =
      entry.employee_id?.trim() || `EMP-${entry.collaborator_id}`;
    const accountNumber = resolveEmployeeAccountNumber(entry);
    const traceNumber = `${DEFAULT_ODFI_ROUTING_8}${nachaDigits(idx + 1, 7)}`;

    const detail =
      '6' +
      '22' +
      DEFAULT_ODFI_ROUTING_8 +
      DEFAULT_ODFI_CHECK_DIGIT +
      nachaAlpha(accountNumber, 17) +
      nachaDigits(cents, 10) +
      nachaAlpha(individualId, 15) +
      nachaAlpha(entry.collaborator_name, 22) +
      '  ' +
      '0' +
      traceNumber;
    lines.push(detail);
  });

  // Record Type 8: Batch Control Record (94 chars)
  const batchControl =
    '8' +
    '220' +
    nachaDigits(entries.length, 6) +
    nachaDigits(entryHashAcc, 10) +
    nachaDigits(0, 12) +
    nachaDigits(totalCreditCents, 12) +
    companyIdent +
    ' '.repeat(19) +
    ' '.repeat(6) +
    DEFAULT_ODFI_ROUTING_8 +
    '0000001';
  lines.push(batchControl);

  // Record Type 9: File Control Record (94 chars)
  const totalLinesBeforePadding = lines.length + 1;
  const blockCount = Math.ceil(totalLinesBeforePadding / NACHA_BLOCK_SIZE);
  const fileControl =
    '9' +
    nachaDigits(1, 6) +
    nachaDigits(blockCount, 6) +
    nachaDigits(entries.length, 8) +
    nachaDigits(entryHashAcc, 10) +
    nachaDigits(0, 12) +
    nachaDigits(totalCreditCents, 12) +
    ' '.repeat(39);
  lines.push(fileControl);

  // Blocking factor padding: pad to a multiple of 10 records with '9' fill lines
  const remainder = lines.length % NACHA_BLOCK_SIZE;
  if (remainder !== 0) {
    const padCount = NACHA_BLOCK_SIZE - remainder;
    const filler = '9'.repeat(NACHA_RECORD_LENGTH);
    for (let i = 0; i < padCount; i++) {
      lines.push(filler);
    }
  }

  return `${lines.join(CRLF)}${CRLF}`;
}

function buildCsvContent(input: AchFileGenerationInput): string {
  const periodStart = toDateOnly(input.periodStart);
  const periodEnd = toDateOnly(input.periodEnd);

  const headers = [
    'disbursement_reference',
    'payroll_run_id',
    'payroll_entry_id',
    'collaborator_id',
    'employee_id',
    'beneficiary_name',
    'routing_number',
    'account_number',
    'transaction_code',
    'currency',
    'net_amount',
    'base_pay',
    'overtime_pay',
    'double_overtime_pay',
    'tips_amount',
    'bonuses',
    'deductions',
    'tax_total',
    'gross_total',
    'period_start',
    'period_end',
  ];

  const rows = input.entries.map((entry, idx) => [
    `PR${input.payrollRunId}-${String(idx + 1).padStart(4, '0')}`,
    input.payrollRunId,
    entry.payroll_entry_id,
    entry.collaborator_id,
    entry.employee_id ?? `EMP-${entry.collaborator_id}`,
    entry.collaborator_name,
    DEFAULT_ROUTING_9,
    resolveEmployeeAccountNumber(entry),
    '22',
    input.currency,
    Number(entry.net_total).toFixed(2),
    Number(entry.base_pay).toFixed(2),
    Number(entry.overtime_pay).toFixed(2),
    Number(entry.double_overtime_pay).toFixed(2),
    Number(entry.tips_amount).toFixed(2),
    Number(entry.bonuses).toFixed(2),
    Number(entry.deductions).toFixed(2),
    Number(entry.tax_total).toFixed(2),
    Number(entry.gross_total).toFixed(2),
    periodStart,
    periodEnd,
  ]);

  return buildCsv(headers, rows);
}

function buildIso20022Content(input: AchFileGenerationInput): string {
  const {
    payrollRunId,
    companyId,
    companyName,
    companyTaxId,
    currency,
    periodStart,
    periodEnd,
    generatedAt,
    entries,
  } = input;

  const totalAmount = roundCurrency(
    entries.reduce((sum, e) => sum + Number(e.net_total), 0),
    2,
  ).toFixed(2);

  const msgId = `PAYROLL-${payrollRunId}-${formatYyyymmdd(generatedAt)}${formatHhmm(generatedAt)}`;
  const pmtInfId = `PMT-PR-${payrollRunId}`;
  const creDtTm = generatedAt.toISOString();
  const reqdExctnDt = toDateOnly(generatedAt);
  const startStr = toDateOnly(periodStart);
  const endStr = toDateOnly(periodEnd);
  const debtorAcctId = resolveCompanyIdentification(companyTaxId, companyId);
  const safeCompany = escapeXml(companyName);
  const safeCurrency = escapeXml(currency);

  const txXml = entries
    .map((entry, idx) => {
      const endToEndId = `PR-${payrollRunId}-E-${entry.payroll_entry_id}-${idx + 1}`;
      const amount = Number(entry.net_total).toFixed(2);
      const creditorName = escapeXml(entry.collaborator_name);
      const creditorAcct = escapeXml(resolveEmployeeAccountNumber(entry));
      const remittance = escapeXml(
        `Payroll Run #${payrollRunId} (${startStr} to ${endStr})`,
      );

      return [
        '      <CdtTrfTxInf>',
        '        <PmtId>',
        `          <EndToEndId>${escapeXml(endToEndId)}</EndToEndId>`,
        '        </PmtId>',
        '        <Amt>',
        `          <InstdAmt Ccy="${safeCurrency}">${amount}</InstdAmt>`,
        '        </Amt>',
        '        <CdtrAgt>',
        '          <FinInstnId>',
        '            <ClrSysMmbId>',
        `              <MmbId>${DEFAULT_ROUTING_9}</MmbId>`,
        '            </ClrSysMmbId>',
        '          </FinInstnId>',
        '        </CdtrAgt>',
        '        <Cdtr>',
        `          <Nm>${creditorName}</Nm>`,
        '        </Cdtr>',
        '        <CdtrAcct>',
        '          <Id>',
        '            <Othr>',
        `              <Id>${creditorAcct}</Id>`,
        '            </Othr>',
        '          </Id>',
        '        </CdtrAcct>',
        '        <RmtInf>',
        `          <Ustrd>${remittance}</Ustrd>`,
        '        </RmtInf>',
        '      </CdtTrfTxInf>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">',
    '  <CstmrCdtTrfInitn>',
    '    <GrpHdr>',
    `      <MsgId>${escapeXml(msgId)}</MsgId>`,
    `      <CreDtTm>${escapeXml(creDtTm)}</CreDtTm>`,
    `      <NbOfTxs>${entries.length}</NbOfTxs>`,
    `      <CtrlSum>${totalAmount}</CtrlSum>`,
    '      <InitgPty>',
    `        <Nm>${safeCompany}</Nm>`,
    '      </InitgPty>',
    '    </GrpHdr>',
    '    <PmtInf>',
    `      <PmtInfId>${escapeXml(pmtInfId)}</PmtInfId>`,
    '      <PmtMtd>TRF</PmtMtd>',
    `      <NbOfTxs>${entries.length}</NbOfTxs>`,
    `      <CtrlSum>${totalAmount}</CtrlSum>`,
    '      <PmtTpInf>',
    '        <CtgyPurp>',
    '          <Cd>SALA</Cd>',
    '        </CtgyPurp>',
    '      </PmtTpInf>',
    `      <ReqdExctnDt>${escapeXml(reqdExctnDt)}</ReqdExctnDt>`,
    '      <Dbtr>',
    `        <Nm>${safeCompany}</Nm>`,
    '      </Dbtr>',
    '      <DbtrAcct>',
    '        <Id>',
    '          <Othr>',
    `            <Id>${escapeXml(debtorAcctId)}</Id>`,
    '          </Othr>',
    '        </Id>',
    `        <Ccy>${safeCurrency}</Ccy>`,
    '      </DbtrAcct>',
    '      <DbtrAgt>',
    '        <FinInstnId>',
    '          <ClrSysMmbId>',
    `            <MmbId>${DEFAULT_ROUTING_9}</MmbId>`,
    '          </ClrSysMmbId>',
    '        </FinInstnId>',
    '      </DbtrAgt>',
    txXml,
    '    </PmtInf>',
    '  </CstmrCdtTrfInitn>',
    '</Document>',
    '',
  ].join('\n');
}

/**
 * Generates an ACH banking disbursement file in NACHA, CSV, or ISO20022 (pain.001.001.03) format,
 * returning the byte buffer, MIME content-type, sanitized file name, and SHA-256 integrity hash.
 */
export function generateAchBankingFile(
  input: AchFileGenerationInput,
): GeneratedAchFile {
  const dateStamp = formatYyyymmdd(input.generatedAt);
  const totalAmount = roundCurrency(
    input.entries.reduce((sum, e) => sum + Number(e.net_total), 0),
    2,
  );

  let content: string;
  let contentType: string;
  let fileName: string;

  switch (input.format) {
    case BankRoutingFormat.NACHA:
      content = buildNachaContent(input);
      contentType = 'text/plain; charset=utf-8';
      fileName = `payroll-run-${input.payrollRunId}-nacha-${dateStamp}.ach`;
      break;
    case BankRoutingFormat.CSV:
      content = buildCsvContent(input);
      contentType = 'text/csv; charset=utf-8';
      fileName = `payroll-run-${input.payrollRunId}-ach-${dateStamp}.csv`;
      break;
    case BankRoutingFormat.ISO20022:
      content = buildIso20022Content(input);
      contentType = 'application/xml; charset=utf-8';
      fileName = `payroll-run-${input.payrollRunId}-iso20022-${dateStamp}.xml`;
      break;
  }

  const buffer = Buffer.from(content, 'utf-8');
  const checksumSha256 = createHash('sha256').update(buffer).digest('hex');

  return {
    format: input.format,
    fileName,
    contentType,
    content,
    buffer,
    checksumSha256,
    totalAmount,
    entryCount: input.entries.length,
  };
}
