import { BankRoutingFormat } from './constants/bank-routing-format.enum';
import {
  AchFileGenerationInput,
  generateAchBankingFile,
} from './payroll-ach-file.formatter';

const makeInput = (
  format: BankRoutingFormat,
  overrides: Partial<AchFileGenerationInput> = {},
): AchFileGenerationInput => ({
  payrollRunId: 10,
  companyId: 1,
  companyName: 'Acme Hospitality LLC',
  companyTaxId: '12-3456789',
  merchantId: 5,
  merchantName: 'Downtown Branch',
  periodStart: '2026-01-01',
  periodEnd: '2026-01-15',
  currency: 'USD',
  format,
  generatedAt: new Date('2026-01-16T14:30:00.000Z'),
  entries: [
    {
      payroll_entry_id: 101,
      collaborator_id: 20,
      employee_id: 'EMP-0020',
      collaborator_name: 'Alice Johnson',
      base_pay: 800,
      overtime_pay: 120,
      double_overtime_pay: 0,
      tips_amount: 150,
      bonuses: 50,
      deductions: 20,
      gross_total: 1120,
      tax_total: 100,
      net_total: 1000,
    },
    {
      payroll_entry_id: 102,
      collaborator_id: 21,
      employee_id: null,
      collaborator_name: 'Bob Smith',
      base_pay: 600,
      overtime_pay: 0,
      double_overtime_pay: 0,
      tips_amount: 45.5,
      bonuses: 0,
      deductions: 0,
      gross_total: 645.5,
      tax_total: 45.5,
      net_total: 600,
    },
  ],
  ...overrides,
});

describe('payroll-ach-file.formatter', () => {
  it('generates a strict 94-char blocked NACHA PPD file with valid totals and SHA-256', () => {
    const file = generateAchBankingFile(makeInput(BankRoutingFormat.NACHA));

    expect(file.format).toBe(BankRoutingFormat.NACHA);
    expect(file.fileName).toBe('payroll-run-10-nacha-20260116.ach');
    expect(file.contentType).toBe('text/plain; charset=utf-8');
    expect(file.entryCount).toBe(2);
    expect(file.totalAmount).toBe(1600);
    expect(file.checksumSha256).toMatch(/^[a-f0-9]{64}$/);

    const lines = file.content.split('\r\n').filter((l) => l.length > 0);
    // 1 header + 1 batch header + 2 details + 1 batch ctrl + 1 file ctrl = 6 -> padded to 10
    expect(lines.length).toBe(10);
    for (const line of lines) {
      expect(line).toHaveLength(94);
    }

    expect(lines[0].startsWith('101 021000021')).toBe(true);
    expect(lines[1].startsWith('5220')).toBe(true);
    expect(lines[1]).toContain('PPDPAYROLL');
    expect(lines[2].startsWith('622021000021')).toBe(true);
    expect(lines[2]).toContain('0000100000'); // $1000.00 in cents
    expect(lines[2]).toContain('ALICE JOHNSON');
    expect(lines[3].startsWith('622021000021')).toBe(true);
    expect(lines[3]).toContain('0000060000'); // $600.00 in cents
    expect(lines[4].startsWith('8220000002')).toBe(true); // 2 entries
    expect(lines[4]).toContain('000000160000'); // $1600.00 total credit cents
    expect(lines[5].startsWith('9000001000001')).toBe(true); // 1 batch, 1 block
    expect(lines[6]).toBe('9'.repeat(94));
    expect(lines[9]).toBe('9'.repeat(94));
  });

  it('generates an RFC 4180 CSV file with formula-injection neutralization', () => {
    const input = makeInput(BankRoutingFormat.CSV);
    input.entries[0].collaborator_name = '=SUM(A1:A2)';

    const file = generateAchBankingFile(input);

    expect(file.format).toBe(BankRoutingFormat.CSV);
    expect(file.fileName).toBe('payroll-run-10-ach-20260116.csv');
    expect(file.contentType).toBe('text/csv; charset=utf-8');
    expect(file.content.startsWith('\uFEFF')).toBe(true);

    const lines = file.content
      .slice(1)
      .split('\r\n')
      .filter((l) => l.length > 0);
    expect(lines).toHaveLength(3); // header + 2 rows
    expect(lines[0]).toContain('disbursement_reference,payroll_run_id');
    expect(lines[1]).toContain("'=SUM(A1:A2)");
    expect(lines[1]).toContain('1000.00');
    expect(lines[2]).toContain('600.00');
  });

  it('generates a well-formed ISO20022 pain.001.001.03 XML document with XML escaping', () => {
    const input = makeInput(BankRoutingFormat.ISO20022, {
      companyName: 'R&D Kitchen <Miami>',
    });
    input.entries[0].collaborator_name = 'O\'Connor & "Partners"';

    const file = generateAchBankingFile(input);

    expect(file.format).toBe(BankRoutingFormat.ISO20022);
    expect(file.fileName).toBe('payroll-run-10-iso20022-20260116.xml');
    expect(file.contentType).toBe('application/xml; charset=utf-8');
    expect(file.content).toContain(
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">',
    );
    expect(file.content).toContain('<NbOfTxs>2</NbOfTxs>');
    expect(file.content).toContain('<CtrlSum>1600.00</CtrlSum>');
    expect(file.content).toContain('<Cd>SALA</Cd>');
    expect(file.content).toContain('<Nm>R&amp;D Kitchen &lt;Miami&gt;</Nm>');
    expect(file.content).toContain(
      '<Nm>O&apos;Connor &amp; &quot;Partners&quot;</Nm>',
    );
    expect(file.content).toContain('<InstdAmt Ccy="USD">1000.00</InstdAmt>');
    expect(file.content).toContain('<InstdAmt Ccy="USD">600.00</InstdAmt>');
  });
});
