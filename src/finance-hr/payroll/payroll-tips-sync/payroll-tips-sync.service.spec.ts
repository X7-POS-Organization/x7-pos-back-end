import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { MerchantPayrollRule } from 'src/core/configuration/merchant-payroll-rule/entity/merchant-payroll-rule.entity';
import { Shift } from 'src/restaurant-operations/shift/shifts/entities/shift.entity';
import { TipAllocation } from 'src/restaurant-operations/tips/tip-allocations/entities/tip-allocation.entity';
import { TipSettlement } from 'src/restaurant-operations/tips/tip-settlements/entities/tip-settlement.entity';
import { PayrollEntry } from '../payroll-entries/entities/payroll-entry.entity';
import { PayrollRunStatus } from '../payroll-runs/constants/payroll-run-status.enum';
import { PayrollRun } from '../payroll-runs/entities/payroll-run.entity';
import { PayrollTipSyncLog } from './entities/payroll-tip-sync-log.entity';
import { PayrollTipsSyncService } from './payroll-tips-sync.service';

describe('PayrollTipsSyncService', () => {
  let service: PayrollTipsSyncService;

  const makeQb = () => {
    const qb = {
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
    return qb;
  };

  let allocationsQb: ReturnType<typeof makeQb>;
  let settlementsQb: ReturnType<typeof makeQb>;

  const payrollRunRepo = { findOne: jest.fn() };
  const payrollEntryRepo = { find: jest.fn(), save: jest.fn() };
  const shiftRepo = { findOne: jest.fn() };
  const tipAllocationRepo = { createQueryBuilder: jest.fn() };
  const tipSettlementRepo = { createQueryBuilder: jest.fn() };
  const payrollRuleRepo = { findOne: jest.fn() };
  const auditRepo = { create: jest.fn(), save: jest.fn() };

  const repoMap = new Map<unknown, unknown>([
    [PayrollRun, payrollRunRepo],
    [PayrollEntry, payrollEntryRepo],
    [Shift, shiftRepo],
    [TipAllocation, tipAllocationRepo],
    [TipSettlement, tipSettlementRepo],
    [MerchantPayrollRule, payrollRuleRepo],
    [PayrollTipSyncLog, auditRepo],
  ]);

  const mockManager = {
    getRepository: jest.fn((entity: unknown) => repoMap.get(entity)),
  };

  const mockDataSource = {
    transaction: jest.fn((cb: (m: typeof mockManager) => unknown) =>
      cb(mockManager),
    ),
  };

  const baseRun: PayrollRun = {
    id: 10,
    company_id: 1,
    merchant_id: 5,
    period_start: new Date('2026-01-01'),
    period_end: new Date('2026-01-15'),
    status: PayrollRunStatus.DRAFT,
    created_at: new Date('2026-01-01T00:00:00Z'),
    approved_at: null,
    deleted_at: null,
  } as PayrollRun;

  const makePayrollEntry = (
    overrides: Partial<PayrollEntry> = {},
  ): PayrollEntry =>
    ({
      id: 100,
      payroll_run_id: 10,
      collaborator_id: 20,
      base_pay: 500,
      overtime_pay: 75,
      double_overtime_pay: 0,
      tips_amount: 0,
      bonuses: 25,
      deductions: 50,
      gross_total: 600,
      tax_total: 60,
      net_total: 490,
      created_at: new Date('2026-01-15T00:00:00Z'),
      deleted_at: null,
      ...overrides,
    }) as PayrollEntry;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PayrollTipsSyncService,
        { provide: DataSource, useValue: mockDataSource },
      ],
    }).compile();

    service = module.get<PayrollTipsSyncService>(PayrollTipsSyncService);
    jest.clearAllMocks();

    allocationsQb = makeQb();
    settlementsQb = makeQb();
    tipAllocationRepo.createQueryBuilder.mockReturnValue(allocationsQb);
    tipSettlementRepo.createQueryBuilder.mockReturnValue(settlementsQb);

    payrollRunRepo.findOne.mockResolvedValue({ ...baseRun });
    payrollRuleRepo.findOne.mockResolvedValue(null);
    payrollEntryRepo.find.mockResolvedValue([]);
    payrollEntryRepo.save.mockImplementation((entries: PayrollEntry[]) =>
      Promise.resolve(entries),
    );
    auditRepo.create.mockImplementation((data: Partial<PayrollTipSyncLog>) => ({
      ...data,
    }));
    auditRepo.save.mockImplementation((log: PayrollTipSyncLog) =>
      Promise.resolve({
        ...log,
        id: 900,
        executed_at: new Date('2026-01-16T12:00:00.000Z'),
      }),
    );
  });

  it('bulk-updates tips_amount for all matching payroll entries and records audit trail', async () => {
    allocationsQb.getRawMany.mockResolvedValue([
      { collaborator_id: 20, amount: '35.50' },
      { collaborator_id: 21, amount: '40.00' },
      { collaborator_id: 99, amount: '15.00' }, // collaborator without a PayrollEntry
    ]);
    settlementsQb.getRawMany.mockResolvedValue([
      { collaborator_id: 20, total_amount: '64.50' }, // collab 20 total = 100.00
    ]);

    const entry20 = makePayrollEntry({ id: 100, collaborator_id: 20 });
    const entry21 = makePayrollEntry({
      id: 101,
      collaborator_id: 21,
      base_pay: 400,
      overtime_pay: 0,
      bonuses: 0,
      deductions: 0,
      tax_total: 40,
      gross_total: 400,
      net_total: 360,
    });
    payrollEntryRepo.find.mockResolvedValue([entry20, entry21]);

    const res = await service.sync({ payroll_run_id: 10 }, 7, 5);

    expect(res.statusCode).toBe(201);
    expect(res.data.updated_entries).toHaveLength(2);
    expect(res.data.updated_entries[0]).toMatchObject({
      id: 100,
      collaborator_id: 20,
      tips_amount: 100,
      gross_total: 700, // 500 + 75 + 0 + 100 + 25
      net_total: 590, // 700 - 50 - 60
    });
    expect(res.data.updated_entries[1]).toMatchObject({
      id: 101,
      collaborator_id: 21,
      tips_amount: 40,
      gross_total: 440,
      net_total: 400,
    });

    // Bulk save called once with both updated entries
    expect(payrollEntryRepo.save).toHaveBeenCalledTimes(1);
    expect(payrollEntryRepo.save).toHaveBeenCalledWith([entry20, entry21]);

    // Summary & Audit trail assertions
    expect(res.data.summary).toEqual({
      allocations_processed: 3,
      settlements_processed: 1,
      entries_updated: 2,
      entries_skipped: 0,
      unmatched_collaborator_ids: [99],
      total_tips_synced: 140,
    });
    expect(res.data.audit).toEqual({
      audit_log_id: 900,
      executed_by_user_id: 7,
      executed_at: '2026-01-16T12:00:00.000Z',
    });
    expect(auditRepo.save).toHaveBeenCalledTimes(1);
    expect(auditRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        payroll_run_id: 10,
        merchant_id: 5,
        executed_by_user_id: 7,
        override_existing: false,
        entries_updated_count: 2,
        total_tips_synced: 140,
      }),
    );
  });

  it('preserves existing manual tips when override_existing is false (default)', async () => {
    allocationsQb.getRawMany.mockResolvedValue([
      { collaborator_id: 20, amount: '80.00' },
      { collaborator_id: 21, amount: '50.00' },
    ]);

    const manualEntry = makePayrollEntry({
      id: 100,
      collaborator_id: 20,
      tips_amount: 45, // manual tip already set
      gross_total: 645,
      net_total: 535,
    });
    const emptyTipsEntry = makePayrollEntry({
      id: 101,
      collaborator_id: 21,
      tips_amount: 0,
    });
    payrollEntryRepo.find.mockResolvedValue([manualEntry, emptyTipsEntry]);

    const res = await service.sync(
      { payroll_run_id: 10, override_existing: false },
      7,
      5,
    );

    expect(res.data.updated_entries).toHaveLength(1);
    expect(res.data.updated_entries[0].collaborator_id).toBe(21);
    expect(res.data.updated_entries[0].tips_amount).toBe(50);

    expect(res.data.skipped_entries).toEqual([
      {
        payroll_entry_id: 100,
        collaborator_id: 20,
        existing_tips_amount: 45,
        aggregated_tips_amount: 80,
        reason: 'existing_tips_preserved',
      },
    ]);
    expect(res.data.summary.entries_updated).toBe(1);
    expect(res.data.summary.entries_skipped).toBe(1);
    expect(res.data.summary.total_tips_synced).toBe(50);
  });

  it('overwrites existing manual tips when override_existing is true', async () => {
    allocationsQb.getRawMany.mockResolvedValue([
      { collaborator_id: 20, amount: '80.00' },
    ]);
    const manualEntry = makePayrollEntry({
      id: 100,
      collaborator_id: 20,
      tips_amount: 45,
      gross_total: 645,
      net_total: 535,
    });
    payrollEntryRepo.find.mockResolvedValue([manualEntry]);

    const res = await service.sync(
      { payroll_run_id: 10, override_existing: true },
      7,
      5,
    );

    expect(res.data.override_existing).toBe(true);
    expect(res.data.skipped_entries).toHaveLength(0);
    expect(res.data.updated_entries).toHaveLength(1);
    expect(res.data.updated_entries[0]).toMatchObject({
      tips_amount: 80,
      gross_total: 680,
      net_total: 570,
    });
  });

  it('applies optional shift_id filter when valid shift is provided', async () => {
    shiftRepo.findOne.mockResolvedValue({
      id: 42,
      merchantId: 5,
      startTime: new Date('2026-01-05T08:00:00Z'),
    });

    const res = await service.sync({ payroll_run_id: 10, shift_id: 42 }, 7, 5);

    expect(res.data.shift_id).toBe(42);
    expect(allocationsQb.andWhere).toHaveBeenCalledWith(
      'allocation.shift_id = :shiftId',
      { shiftId: 42 },
    );
    expect(settlementsQb.andWhere).toHaveBeenCalledWith(
      'settlement.shift_id = :shiftId',
      { shiftId: 42 },
    );
  });

  it('throws 404 NotFound when payroll run does not exist', async () => {
    payrollRunRepo.findOne.mockResolvedValueOnce(null);

    await expect(service.sync({ payroll_run_id: 999 }, 7, 5)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('throws 403 Forbidden when payroll run belongs to another merchant', async () => {
    payrollRunRepo.findOne.mockResolvedValueOnce({
      ...baseRun,
      merchant_id: 8,
    });

    await expect(service.sync({ payroll_run_id: 10 }, 7, 5)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws 400 BadRequest when payroll run is already approved or paid', async () => {
    payrollRunRepo.findOne.mockResolvedValueOnce({
      ...baseRun,
      status: PayrollRunStatus.APPROVED,
    });

    await expect(service.sync({ payroll_run_id: 10 }, 7, 5)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('throws 404 NotFound when shift_id does not exist', async () => {
    shiftRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.sync({ payroll_run_id: 10, shift_id: 777 }, 7, 5),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws 400 BadRequest when shift belongs to another merchant', async () => {
    shiftRepo.findOne.mockResolvedValueOnce({
      id: 42,
      merchantId: 99,
      startTime: new Date('2026-01-05T08:00:00Z'),
    });

    await expect(
      service.sync({ payroll_run_id: 10, shift_id: 42 }, 7, 5),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 400 BadRequest when shift falls outside the payroll run period', async () => {
    shiftRepo.findOne.mockResolvedValueOnce({
      id: 42,
      merchantId: 5,
      startTime: new Date('2026-02-01T08:00:00Z'),
    });

    await expect(
      service.sync({ payroll_run_id: 10, shift_id: 42 }, 7, 5),
    ).rejects.toThrow(BadRequestException);
  });

  it('clamps net_total to 0 when allowNegativePayroll is false', async () => {
    payrollRuleRepo.findOne.mockResolvedValueOnce({
      id: 1,
      merchant_id: 5,
      status: 'active',
      roundingPrecision: 2,
      allowNegativePayroll: false,
    });
    allocationsQb.getRawMany.mockResolvedValue([
      { collaborator_id: 20, amount: '20.00' },
    ]);
    payrollEntryRepo.find.mockResolvedValue([
      makePayrollEntry({
        id: 100,
        collaborator_id: 20,
        base_pay: 100,
        overtime_pay: 0,
        bonuses: 0,
        deductions: 300,
        tax_total: 0,
        tips_amount: 0,
      }),
    ]);

    const res = await service.sync({ payroll_run_id: 10 }, 7, 5);
    expect(res.data.updated_entries[0].gross_total).toBe(120);
    expect(res.data.updated_entries[0].net_total).toBe(0);
  });
});
