import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource, QueryFailedError } from 'typeorm';
import { OvertimeCalculationType } from 'src/core/configuration/constants/overtime-calculation-type.enum';
import { OvertimeRateType } from 'src/core/configuration/constants/overtime-rate-type.enum';
import { MerchantOvertimeRule } from 'src/core/configuration/merchant-overtime-rule/entity/merchant-overtime-rule.entity';
import { MerchantPayrollRule } from 'src/core/configuration/merchant-payroll-rule/entity/merchant-payroll-rule.entity';
import { ContractType } from 'src/finance-hr/hr/collaborator-contracts/constants/contract-type.enum';
import { PayFrequency } from 'src/finance-hr/hr/collaborator-contracts/constants/pay-frequency.enum';
import { CollaboratorContract } from 'src/finance-hr/hr/collaborator-contracts/entities/collaborator-contract.entity';
import { TimeEntry } from 'src/finance-hr/hr/collaborator-time-entries/entities/time-entry.entity';
import { PayrollEntry } from '../payroll-entries/entities/payroll-entry.entity';
import { PayrollRunStatus } from '../payroll-runs/constants/payroll-run-status.enum';
import { PayrollRun } from '../payroll-runs/entities/payroll-run.entity';
import { PayrollTimeSyncEntry } from './entities/payroll-time-sync-entry.entity';
import { PayrollTimeSyncService } from './payroll-time-sync.service';

describe('PayrollTimeSyncService', () => {
  let service: PayrollTimeSyncService;

  const payrollRunRepo = { findOne: jest.fn() };
  const payrollEntryRepo = {
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };
  const timeEntryRepo = { find: jest.fn() };
  const contractRepo = { find: jest.fn() };
  const syncRepo = {
    find: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };
  const overtimeRuleRepo = { find: jest.fn() };
  const payrollRuleRepo = { findOne: jest.fn() };

  const repoMap = new Map<unknown, unknown>([
    [PayrollRun, payrollRunRepo],
    [PayrollEntry, payrollEntryRepo],
    [TimeEntry, timeEntryRepo],
    [CollaboratorContract, contractRepo],
    [PayrollTimeSyncEntry, syncRepo],
    [MerchantOvertimeRule, overtimeRuleRepo],
    [MerchantPayrollRule, payrollRuleRepo],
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

  const baseTimeEntry: TimeEntry = {
    id: 101,
    company_id: 1,
    merchant_id: 5,
    collaborator_id: 20,
    shift_id: null,
    clock_in: new Date('2026-01-05T08:00:00Z'),
    clock_out: new Date('2026-01-05T18:30:00Z'), // 10.5h raw - 0.5h break = 10h net (8 reg + 2 OT)
    break_minutes: 30,
    regular_hours: 8,
    overtime_hours: 2,
    double_overtime_hours: 0,
    approved: true,
    adjustment_reason: null,
    is_edited: false,
    edited_by_user_id: null,
    edited_at: null,
    created_at: new Date('2026-01-05T18:30:00Z'),
    updated_at: new Date('2026-01-05T18:30:00Z'),
  } as TimeEntry;

  const baseContract: CollaboratorContract = {
    id: 30,
    company_id: 1,
    merchant_id: 5,
    collaborator_id: 20,
    contract_type: ContractType.HOURLY,
    pay_frequency: PayFrequency.HOURLY,
    working_hours_per_week: 40,
    base_salary: 0,
    hourly_rate: 20,
    overtime_multiplier: 1.5,
    double_overtime_multiplier: 2.0,
    tips_included_in_payroll: false,
    active: true,
    start_date: new Date('2025-01-01'),
    end_date: null,
  } as CollaboratorContract;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PayrollTimeSyncService,
        { provide: DataSource, useValue: mockDataSource },
      ],
    }).compile();

    service = module.get<PayrollTimeSyncService>(PayrollTimeSyncService);
    jest.clearAllMocks();

    // Default happy-path mock setup
    payrollRunRepo.findOne.mockResolvedValue({ ...baseRun });
    timeEntryRepo.find.mockResolvedValue([{ ...baseTimeEntry }]);
    syncRepo.find.mockResolvedValue([]);
    overtimeRuleRepo.find.mockResolvedValue([]);
    payrollRuleRepo.findOne.mockResolvedValue(null);
    contractRepo.find.mockResolvedValue([{ ...baseContract }]);
    payrollEntryRepo.findOne.mockResolvedValue(null);
    payrollEntryRepo.create.mockImplementation(
      (data: Partial<PayrollEntry>) => ({
        id: 500,
        created_at: new Date('2026-01-16T00:00:00Z'),
        deleted_at: null,
        ...data,
      }),
    );
    payrollEntryRepo.save.mockImplementation((entity: PayrollEntry) =>
      Promise.resolve({
        ...entity,
        id: entity.id ?? 500,
        created_at: entity.created_at ?? new Date('2026-01-16T00:00:00Z'),
      }),
    );
    syncRepo.create.mockImplementation(
      (data: Partial<PayrollTimeSyncEntry>) => data,
    );
    syncRepo.save.mockImplementation((rows: PayrollTimeSyncEntry[]) =>
      Promise.resolve(rows),
    );
  });

  it('creates a new PayrollEntry with accurate base_pay and overtime_pay (201)', async () => {
    const result = await service.convert(
      {
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      },
      5,
    );

    expect(result.statusCode).toBe(201);
    expect(result.data.payroll_run_id).toBe(10);
    expect(result.data.merchant_id).toBe(5);
    expect(result.data.processed_time_entry_ids).toEqual([101]);
    expect(result.data.payroll_entries).toHaveLength(1);

    const entry = result.data.payroll_entries[0];
    expect(entry.collaborator_id).toBe(20);
    expect(entry.base_pay).toBe(160); // 8h * $20
    expect(entry.overtime_pay).toBe(60); // 2h * $20 * 1.5
    expect(entry.double_overtime_pay).toBe(0);
    expect(entry.gross_total).toBe(220);
    expect(entry.net_total).toBe(220);

    expect(result.data.summary).toEqual({
      time_entries_processed: 1,
      payroll_entries_created: 1,
      payroll_entries_updated: 0,
      total_regular_hours: 8,
      total_overtime_hours: 2,
      total_double_overtime_hours: 0,
      total_base_pay: 160,
      total_overtime_pay: 60,
      total_double_overtime_pay: 0,
    });
    expect(syncRepo.save).toHaveBeenCalledTimes(1);
  });

  it('updates an existing active PayrollEntry and preserves tips, bonuses, deductions, and taxes', async () => {
    const existingPayrollEntry: PayrollEntry = {
      id: 77,
      payroll_run_id: 10,
      collaborator_id: 20,
      base_pay: 100,
      overtime_pay: 0,
      double_overtime_pay: 0,
      tips_amount: 50,
      bonuses: 25,
      deductions: 30,
      gross_total: 175,
      tax_total: 40,
      net_total: 105,
      created_at: new Date('2026-01-15T00:00:00Z'),
      deleted_at: null,
    } as PayrollEntry;

    payrollEntryRepo.findOne.mockResolvedValue({ ...existingPayrollEntry });

    const result = await service.convert(
      {
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      },
      5,
    );

    expect(result.statusCode).toBe(201);
    expect(result.data.summary.payroll_entries_created).toBe(0);
    expect(result.data.summary.payroll_entries_updated).toBe(1);

    const updated = result.data.payroll_entries[0];
    expect(updated.id).toBe(77);
    expect(updated.base_pay).toBe(260); // 100 + 160
    expect(updated.overtime_pay).toBe(60);
    expect(updated.double_overtime_pay).toBe(0);
    expect(updated.tips_amount).toBe(50);
    expect(updated.bonuses).toBe(25);
    expect(updated.gross_total).toBe(395); // 260 + 60 + 0 + 50 + 25
    expect(updated.net_total).toBe(325); // 395 - 30 - 40
  });

  it('applies merchant overtime rules including double_overtime_pay', async () => {
    timeEntryRepo.find.mockResolvedValue([
      {
        ...baseTimeEntry,
        clock_in: new Date('2026-01-05T06:00:00Z'),
        clock_out: new Date('2026-01-05T20:00:00Z'), // 14h net
        break_minutes: 0,
      },
    ]);
    overtimeRuleRepo.find.mockResolvedValue([
      {
        id: 1,
        merchant_id: 5,
        status: 'active',
        calculationMethod: OvertimeCalculationType.DAILY,
        thresholdHours: 8,
        maxHours: 12,
        rateMethod: OvertimeRateType.PERCENTAGE,
        rateValue: 150,
        appliesOnHolidays: true,
        appliesOnWeekends: true,
        priority: 1,
      },
    ]);

    const result = await service.convert({
      payroll_run_id: 10,
      merchant_id: 5,
      time_entry_ids: [101],
    });

    const entry = result.data.payroll_entries[0];
    expect(entry.base_pay).toBe(160); // 8h * 20
    expect(entry.overtime_pay).toBe(120); // 4h * 20 * 1.5
    expect(entry.double_overtime_pay).toBe(80); // 2h * 20 * 2.0
    expect(entry.gross_total).toBe(360);
  });

  it('throws 409 Conflict when any time_entry_id was already converted in the same payroll run', async () => {
    syncRepo.find.mockResolvedValueOnce([
      { id: 1, payroll_run_id: 10, time_entry_id: 101 },
    ]);

    await expect(
      service.convert({
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('translates concurrent DB unique violation (23505) into 409 Conflict', async () => {
    const pgErr = new QueryFailedError('INSERT', [], {
      code: '23505',
    } as unknown as Error);
    syncRepo.save.mockRejectedValueOnce(pgErr);

    await expect(
      service.convert({
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('throws 403 Forbidden when scoped merchant does not match payload merchant_id', async () => {
    await expect(
      service.convert(
        {
          payroll_run_id: 10,
          merchant_id: 5,
          time_entry_ids: [101],
        },
        99,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('throws 404 NotFound when payroll run does not exist', async () => {
    payrollRunRepo.findOne.mockResolvedValueOnce(null);

    await expect(
      service.convert({
        payroll_run_id: 999,
        merchant_id: 5,
        time_entry_ids: [101],
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws 400 BadRequest when payroll run belongs to a different merchant', async () => {
    payrollRunRepo.findOne.mockResolvedValueOnce({
      ...baseRun,
      merchant_id: 8,
    });

    await expect(
      service.convert({
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 400 BadRequest when payroll run is already approved or paid', async () => {
    payrollRunRepo.findOne.mockResolvedValueOnce({
      ...baseRun,
      status: PayrollRunStatus.PAID,
    });

    await expect(
      service.convert({
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 400 BadRequest when any requested time_entry_id is missing', async () => {
    timeEntryRepo.find.mockResolvedValueOnce([{ ...baseTimeEntry }]);

    await expect(
      service.convert({
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101, 999],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 400 BadRequest when time entries belong to another merchant', async () => {
    timeEntryRepo.find.mockResolvedValueOnce([
      { ...baseTimeEntry, merchant_id: 99 },
    ]);

    await expect(
      service.convert({
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 400 BadRequest when time entries fall outside the payroll run period', async () => {
    timeEntryRepo.find.mockResolvedValueOnce([
      {
        ...baseTimeEntry,
        clock_in: new Date('2026-02-01T08:00:00Z'),
        clock_out: new Date('2026-02-01T16:00:00Z'),
      },
    ]);

    await expect(
      service.convert({
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 400 BadRequest when time entries are unverified (approved = false)', async () => {
    timeEntryRepo.find.mockResolvedValueOnce([
      { ...baseTimeEntry, approved: false },
    ]);

    await expect(
      service.convert({
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 400 BadRequest when time entries are open (missing clock_out)', async () => {
    timeEntryRepo.find.mockResolvedValueOnce([
      { ...baseTimeEntry, clock_out: null },
    ]);

    await expect(
      service.convert({
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 400 BadRequest when collaborator has no active contract', async () => {
    contractRepo.find.mockResolvedValueOnce([]);

    await expect(
      service.convert({
        payroll_run_id: 10,
        merchant_id: 5,
        time_entry_ids: [101],
      }),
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
    payrollEntryRepo.findOne.mockResolvedValueOnce({
      id: 77,
      payroll_run_id: 10,
      collaborator_id: 20,
      base_pay: 0,
      overtime_pay: 0,
      double_overtime_pay: 0,
      tips_amount: 0,
      bonuses: 0,
      deductions: 500,
      gross_total: 0,
      tax_total: 0,
      net_total: 0,
      created_at: new Date('2026-01-15T00:00:00Z'),
      deleted_at: null,
    });

    const result = await service.convert({
      payroll_run_id: 10,
      merchant_id: 5,
      time_entry_ids: [101],
    });

    expect(result.data.payroll_entries[0].gross_total).toBe(220);
    expect(result.data.payroll_entries[0].net_total).toBe(0);
  });
});
