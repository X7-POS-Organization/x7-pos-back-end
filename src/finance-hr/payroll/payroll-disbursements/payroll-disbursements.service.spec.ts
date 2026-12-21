import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { MerchantPayrollRule } from 'src/core/configuration/merchant-payroll-rule/entity/merchant-payroll-rule.entity';
import { Company } from 'src/platform-saas/companies/entities/company.entity';
import { Merchant } from 'src/platform-saas/merchants/entities/merchant.entity';
import { PayrollEntry } from '../payroll-entries/entities/payroll-entry.entity';
import { PayrollRunStatus } from '../payroll-runs/constants/payroll-run-status.enum';
import { PayrollRun } from '../payroll-runs/entities/payroll-run.entity';
import { BankRoutingFormat } from './constants/bank-routing-format.enum';
import { PayrollDisbursement } from './entities/payroll-disbursement.entity';
import { PayrollDisbursementsService } from './payroll-disbursements.service';

describe('PayrollDisbursementsService', () => {
  let service: PayrollDisbursementsService;

  const payrollRunRepo = { findOne: jest.fn(), save: jest.fn() };
  const payrollEntryRepo = { find: jest.fn() };
  const companyRepo = { findOne: jest.fn() };
  const merchantRepo = { findOne: jest.fn() };
  const payrollRuleRepo = { findOne: jest.fn() };
  const disbursementRepo = { create: jest.fn(), save: jest.fn() };

  const repoMap = new Map<unknown, unknown>([
    [PayrollRun, payrollRunRepo],
    [PayrollEntry, payrollEntryRepo],
    [Company, companyRepo],
    [Merchant, merchantRepo],
    [MerchantPayrollRule, payrollRuleRepo],
    [PayrollDisbursement, disbursementRepo],
  ]);

  const mockManager = {
    getRepository: jest.fn((entity: unknown) => repoMap.get(entity)),
  };

  const mockDataSource = {
    transaction: jest.fn((cb: (m: typeof mockManager) => unknown) =>
      cb(mockManager),
    ),
  };

  const approvedRun: PayrollRun = {
    id: 10,
    company_id: 1,
    merchant_id: 5,
    period_start: new Date('2026-01-01'),
    period_end: new Date('2026-01-15'),
    status: PayrollRunStatus.APPROVED,
    created_at: new Date('2026-01-01T00:00:00Z'),
    approved_at: new Date('2026-01-15T20:00:00Z'),
    deleted_at: null,
  } as PayrollRun;

  const payableEntries: PayrollEntry[] = [
    {
      id: 101,
      payroll_run_id: 10,
      collaborator_id: 20,
      collaborator: { id: 20, name: 'Alice Chef', employeeId: 'EMP-20' },
      base_pay: 800,
      overtime_pay: 120,
      double_overtime_pay: 0,
      tips_amount: 100,
      bonuses: 0,
      deductions: 20,
      gross_total: 1020,
      tax_total: 100,
      net_total: 900,
      deleted_at: null,
    } as PayrollEntry,
    {
      id: 102,
      payroll_run_id: 10,
      collaborator_id: 21,
      collaborator: { id: 21, name: 'Zero Net', employeeId: null },
      base_pay: 0,
      overtime_pay: 0,
      double_overtime_pay: 0,
      tips_amount: 0,
      bonuses: 0,
      deductions: 0,
      gross_total: 0,
      tax_total: 0,
      net_total: 0,
      deleted_at: null,
    } as PayrollEntry,
  ];

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PayrollDisbursementsService,
        { provide: DataSource, useValue: mockDataSource },
      ],
    }).compile();

    service = module.get<PayrollDisbursementsService>(
      PayrollDisbursementsService,
    );
    jest.clearAllMocks();

    payrollRunRepo.findOne.mockResolvedValue({ ...approvedRun });
    payrollRunRepo.save.mockImplementation((run: PayrollRun) =>
      Promise.resolve(run),
    );
    payrollEntryRepo.find.mockResolvedValue(payableEntries);
    companyRepo.findOne.mockResolvedValue({
      id: 1,
      name: 'Acme Restaurant',
      legal_name: 'Acme Restaurant LLC',
      tax_id: '12-3456789',
      base_currency: 'USD',
    });
    merchantRepo.findOne.mockResolvedValue({
      id: 5,
      name: 'Main Branch',
    });
    payrollRuleRepo.findOne.mockResolvedValue(null);
    disbursementRepo.create.mockImplementation(
      (data: Partial<PayrollDisbursement>) => ({ ...data }),
    );
    disbursementRepo.save.mockImplementation((d: PayrollDisbursement) =>
      Promise.resolve({ ...d, id: 700 }),
    );
  });

  it('generates a NACHA file, records tracking log, and transitions PayrollRun to PAID', async () => {
    const result = await service.generateAchFile(
      { payroll_run_id: 10, bank_routing_format: BankRoutingFormat.NACHA },
      7,
      5,
    );

    expect(result.disbursementId).toBe(700);
    expect(result.payrollRunId).toBe(10);
    expect(result.format).toBe(BankRoutingFormat.NACHA);
    expect(result.payrollRunStatus).toBe(PayrollRunStatus.PAID);
    expect(result.entryCount).toBe(1); // skips net_total === 0 entry
    expect(result.totalAmount).toBe(900);
    expect(result.buffer.length).toBeGreaterThan(0);
    expect(result.checksumSha256).toMatch(/^[a-f0-9]{64}$/);

    // Tracking log persisted
    expect(disbursementRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        payroll_run_id: 10,
        company_id: 1,
        merchant_id: 5,
        generated_by_user_id: 7,
        bank_routing_format: BankRoutingFormat.NACHA,
        entry_count: 1,
        total_amount: 900,
        status: 'dispatched',
      }),
    );
    expect(disbursementRepo.save).toHaveBeenCalledTimes(1);

    // Parent PayrollRun transitioned from APPROVED -> PAID
    expect(payrollRunRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 10,
        status: PayrollRunStatus.PAID,
      }),
    );
  });

  it('supports CSV and ISO20022 formats and uses MerchantPayrollRule currency', async () => {
    payrollRuleRepo.findOne.mockResolvedValue({
      id: 1,
      merchant_id: 5,
      status: 'active',
      currency: 'EUR',
    });

    const csvRes = await service.generateAchFile(
      { payroll_run_id: 10, bank_routing_format: BankRoutingFormat.CSV },
      7,
      5,
    );
    expect(csvRes.contentType).toBe('text/csv; charset=utf-8');
    expect(csvRes.currency).toBe('EUR');
    expect(csvRes.buffer.toString('utf-8')).toContain(',EUR,900.00,');

    payrollRunRepo.findOne.mockResolvedValue({ ...approvedRun });
    const xmlRes = await service.generateAchFile(
      { payroll_run_id: 10, bank_routing_format: BankRoutingFormat.ISO20022 },
      7,
      5,
    );
    expect(xmlRes.contentType).toBe('application/xml; charset=utf-8');
    expect(xmlRes.buffer.toString('utf-8')).toContain(
      '<InstdAmt Ccy="EUR">900.00</InstdAmt>',
    );
  });

  it.each([
    PayrollRunStatus.DRAFT,
    PayrollRunStatus.CALCULATED,
    PayrollRunStatus.PAID,
  ])(
    'rejects PayrollRun in %s status with 403 Forbidden (Approval State Guard)',
    async (status) => {
      payrollRunRepo.findOne.mockResolvedValueOnce({ ...approvedRun, status });

      await expect(
        service.generateAchFile(
          { payroll_run_id: 10, bank_routing_format: BankRoutingFormat.NACHA },
          7,
          5,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(disbursementRepo.save).not.toHaveBeenCalled();
      expect(payrollRunRepo.save).not.toHaveBeenCalled();
    },
  );

  it('throws 404 NotFound when payroll run does not exist', async () => {
    payrollRunRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.generateAchFile(
        { payroll_run_id: 999, bank_routing_format: BankRoutingFormat.NACHA },
        7,
        5,
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws 403 Forbidden when scoped merchant does not own the payroll run', async () => {
    payrollRunRepo.findOne.mockResolvedValueOnce({
      ...approvedRun,
      merchant_id: 99,
    });

    await expect(
      service.generateAchFile(
        { payroll_run_id: 10, bank_routing_format: BankRoutingFormat.NACHA },
        7,
        5,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('throws 400 BadRequest when payroll run has no payable entries (net_total > 0)', async () => {
    payrollEntryRepo.find.mockResolvedValueOnce([payableEntries[1]]);

    await expect(
      service.generateAchFile(
        { payroll_run_id: 10, bank_routing_format: BankRoutingFormat.NACHA },
        7,
        5,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(payrollRunRepo.save).not.toHaveBeenCalled();
  });
});
