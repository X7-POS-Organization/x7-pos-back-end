import { OvertimeCalculationType } from 'src/core/configuration/constants/overtime-calculation-type.enum';
import { OvertimeRateType } from 'src/core/configuration/constants/overtime-rate-type.enum';
import { MerchantOvertimeRule } from 'src/core/configuration/merchant-overtime-rule/entity/merchant-overtime-rule.entity';
import { ContractType } from 'src/finance-hr/hr/collaborator-contracts/constants/contract-type.enum';
import { PayFrequency } from 'src/finance-hr/hr/collaborator-contracts/constants/pay-frequency.enum';
import { CollaboratorContract } from 'src/finance-hr/hr/collaborator-contracts/entities/collaborator-contract.entity';
import { TimeEntry } from 'src/finance-hr/hr/collaborator-time-entries/entities/time-entry.entity';
import {
  calculateCollaboratorTimeEntriesPay,
  computeNetWorkedHours,
  computeOvertimeHourlyRate,
  getIsoWeekKey,
  resolveHourlyRate,
} from './payroll-time-sync.calculator';

const makeContract = (
  overrides: Partial<CollaboratorContract> = {},
): CollaboratorContract =>
  ({
    id: 1,
    company_id: 1,
    merchant_id: 1,
    collaborator_id: 10,
    contract_type: ContractType.HOURLY,
    pay_frequency: PayFrequency.HOURLY,
    working_hours_per_week: 40,
    base_salary: 0,
    hourly_rate: 20,
    overtime_multiplier: 1.5,
    double_overtime_multiplier: 2.0,
    active: true,
    start_date: new Date('2026-01-01'),
    end_date: null,
    ...overrides,
  }) as CollaboratorContract;

const makeTimeEntry = (
  id: number,
  clockInIso: string,
  clockOutIso: string,
  breakMinutes = 0,
): TimeEntry =>
  ({
    id,
    company_id: 1,
    merchant_id: 1,
    collaborator_id: 10,
    clock_in: new Date(clockInIso),
    clock_out: new Date(clockOutIso),
    break_minutes: breakMinutes,
    approved: true,
    regular_hours: 0,
    overtime_hours: 0,
    double_overtime_hours: 0,
  }) as TimeEntry;

const makeRule = (
  overrides: Partial<MerchantOvertimeRule>,
): MerchantOvertimeRule =>
  ({
    id: 1,
    merchant_id: 1,
    status: 'active',
    name: 'Rule',
    description: 'Test rule',
    calculationMethod: OvertimeCalculationType.DAILY,
    thresholdHours: 8,
    maxHours: 12,
    rateMethod: OvertimeRateType.PERCENTAGE,
    rateValue: 150,
    appliesOnHolidays: true,
    appliesOnWeekends: true,
    priority: 1,
    ...overrides,
  }) as MerchantOvertimeRule;

describe('payroll-time-sync.calculator', () => {
  describe('computeNetWorkedHours', () => {
    it('subtracts unpaid break minutes from raw elapsed hours', () => {
      const net = computeNetWorkedHours(
        new Date('2026-01-05T08:00:00Z'),
        new Date('2026-01-05T17:00:00Z'),
        60,
      );
      expect(net).toBe(8);
    });

    it('clamps to 0 if break minutes exceed elapsed duration', () => {
      const net = computeNetWorkedHours(
        new Date('2026-01-05T08:00:00Z'),
        new Date('2026-01-05T08:30:00Z'),
        60,
      );
      expect(net).toBe(0);
    });
  });

  describe('resolveHourlyRate', () => {
    it('returns hourly_rate directly when positive', () => {
      expect(resolveHourlyRate(makeContract({ hourly_rate: 25 }))).toBe(25);
    });

    it('derives hourly rate from weekly base_salary when hourly_rate is 0', () => {
      expect(
        resolveHourlyRate(
          makeContract({
            hourly_rate: 0,
            base_salary: 1000,
            pay_frequency: PayFrequency.WEEKLY,
            working_hours_per_week: 40,
          }),
        ),
      ).toBe(25);
    });

    it('derives hourly rate from biweekly base_salary', () => {
      expect(
        resolveHourlyRate(
          makeContract({
            hourly_rate: 0,
            base_salary: 1600,
            pay_frequency: PayFrequency.BIWEEKLY,
            working_hours_per_week: 40,
          }),
        ),
      ).toBe(20);
    });

    it('returns null when neither hourly_rate nor base_salary is positive', () => {
      expect(
        resolveHourlyRate(makeContract({ hourly_rate: 0, base_salary: 0 })),
      ).toBeNull();
    });
  });

  describe('computeOvertimeHourlyRate', () => {
    it('supports percentage, multiplier, and fixed_amount rate methods', () => {
      expect(
        computeOvertimeHourlyRate(
          20,
          makeRule({ rateMethod: OvertimeRateType.PERCENTAGE, rateValue: 150 }),
          1.5,
        ),
      ).toBe(30);
      expect(
        computeOvertimeHourlyRate(
          20,
          makeRule({ rateMethod: OvertimeRateType.MULTIPLIER, rateValue: 2 }),
          1.5,
        ),
      ).toBe(40);
      expect(
        computeOvertimeHourlyRate(
          20,
          makeRule({
            rateMethod: OvertimeRateType.FIXED_AMOUNT,
            rateValue: 35,
          }),
          1.5,
        ),
      ).toBe(35);
    });
  });

  describe('getIsoWeekKey', () => {
    it('groups Monday through Sunday into the same ISO week', () => {
      expect(getIsoWeekKey('2026-01-05')).toBe('2026-W02'); // Monday
      expect(getIsoWeekKey('2026-01-11')).toBe('2026-W02'); // Sunday
      expect(getIsoWeekKey('2026-01-12')).toBe('2026-W03'); // Next Monday
    });
  });

  describe('calculateCollaboratorTimeEntriesPay', () => {
    it('calculates base pay = net_worked_hours * hourly_rate for standard <= 8h shift', () => {
      const entry = makeTimeEntry(
        1,
        '2026-01-05T08:00:00Z',
        '2026-01-05T16:30:00Z',
        30,
      );
      const [calc] = calculateCollaboratorTimeEntriesPay({
        entries: [entry],
        contract: makeContract({ hourly_rate: 20 }),
        hourlyRate: 20,
        overtimeRules: [],
      });

      expect(calc).toEqual({
        time_entry_id: 1,
        collaborator_id: 10,
        net_worked_hours: 8,
        regular_hours: 8,
        overtime_hours: 0,
        double_overtime_hours: 0,
        hourly_rate: 20,
        base_pay: 160,
        overtime_pay: 0,
        double_overtime_pay: 0,
      });
    });

    it('partitions >8h and >12h into base_pay, overtime_pay, and double_overtime_pay', () => {
      const entry = makeTimeEntry(
        1,
        '2026-01-05T06:00:00Z',
        '2026-01-05T20:00:00Z',
        0,
      ); // 14h net
      const [calc] = calculateCollaboratorTimeEntriesPay({
        entries: [entry],
        contract: makeContract({
          hourly_rate: 20,
          overtime_multiplier: 1.5,
          double_overtime_multiplier: 2.0,
        }),
        hourlyRate: 20,
        overtimeRules: [],
      });

      expect(calc.net_worked_hours).toBe(14);
      expect(calc.regular_hours).toBe(8);
      expect(calc.overtime_hours).toBe(4);
      expect(calc.double_overtime_hours).toBe(2);
      expect(calc.base_pay).toBe(160);
      expect(calc.overtime_pay).toBe(120);
      expect(calc.double_overtime_pay).toBe(80);
    });

    it('uses configured two-tier daily MerchantOvertimeRule multipliers', () => {
      const entry = makeTimeEntry(
        1,
        '2026-01-05T06:00:00Z',
        '2026-01-05T19:00:00Z',
        0,
      ); // 13h net
      const rules = [
        makeRule({
          id: 1,
          calculationMethod: OvertimeCalculationType.DAILY,
          thresholdHours: 8,
          maxHours: 10,
          rateMethod: OvertimeRateType.PERCENTAGE,
          rateValue: 175, // 1.75x
          priority: 1,
        }),
        makeRule({
          id: 2,
          calculationMethod: OvertimeCalculationType.DAILY,
          thresholdHours: 10,
          maxHours: 24,
          rateMethod: OvertimeRateType.MULTIPLIER,
          rateValue: 3, // 3x
          priority: 2,
        }),
      ];

      const [calc] = calculateCollaboratorTimeEntriesPay({
        entries: [entry],
        contract: makeContract({ hourly_rate: 10 }),
        hourlyRate: 10,
        overtimeRules: rules,
      });

      expect(calc.regular_hours).toBe(8);
      expect(calc.overtime_hours).toBe(2); // hours 8..10
      expect(calc.double_overtime_hours).toBe(3); // hours 10..13
      expect(calc.base_pay).toBe(80);
      expect(calc.overtime_pay).toBe(35); // 2 * 10 * 1.75
      expect(calc.double_overtime_pay).toBe(90); // 3 * 10 * 3
    });

    it('accumulates multiple punches on the same calendar day', () => {
      const morning = makeTimeEntry(
        1,
        '2026-01-05T07:00:00Z',
        '2026-01-05T13:00:00Z',
        0,
      ); // 6h
      const evening = makeTimeEntry(
        2,
        '2026-01-05T14:00:00Z',
        '2026-01-05T21:00:00Z',
        0,
      ); // 7h -> total 13h

      const [calc1, calc2] = calculateCollaboratorTimeEntriesPay({
        entries: [evening, morning], // intentionally unsorted
        contract: makeContract({ hourly_rate: 20 }),
        hourlyRate: 20,
        overtimeRules: [],
      });

      expect(calc1.time_entry_id).toBe(1);
      expect(calc1.regular_hours).toBe(6);
      expect(calc1.overtime_hours).toBe(0);
      expect(calc1.base_pay).toBe(120);

      expect(calc2.time_entry_id).toBe(2);
      expect(calc2.regular_hours).toBe(2); // 6..8
      expect(calc2.overtime_hours).toBe(4); // 8..12
      expect(calc2.double_overtime_hours).toBe(1); // 12..13
      expect(calc2.base_pay).toBe(40);
      expect(calc2.overtime_pay).toBe(120);
      expect(calc2.double_overtime_pay).toBe(40);
    });

    it('applies weekly overtime threshold across 6x8h days without pyramiding', () => {
      // Monday Jan 5 through Saturday Jan 10, 2026: 6 shifts * 8h = 48h
      const entries = [5, 6, 7, 8, 9, 10].map((day, idx) =>
        makeTimeEntry(
          idx + 1,
          `2026-01-${String(day).padStart(2, '0')}T08:00:00Z`,
          `2026-01-${String(day).padStart(2, '0')}T16:00:00Z`,
          0,
        ),
      );

      const results = calculateCollaboratorTimeEntriesPay({
        entries,
        contract: makeContract({ hourly_rate: 25, working_hours_per_week: 40 }),
        hourlyRate: 25,
        overtimeRules: [],
      });

      // Days 1-5: 8h regular each
      for (let i = 0; i < 5; i++) {
        expect(results[i].regular_hours).toBe(8);
        expect(results[i].overtime_hours).toBe(0);
        expect(results[i].base_pay).toBe(200);
      }

      // Day 6: all 8h are weekly overtime
      expect(results[5].regular_hours).toBe(0);
      expect(results[5].overtime_hours).toBe(8);
      expect(results[5].base_pay).toBe(0);
      expect(results[5].overtime_pay).toBe(300); // 8 * 25 * 1.5
    });

    it('supports weekly-only MerchantOvertimeRule without artificial daily threshold', () => {
      // 3 shifts of 10h = 30h total (under 40h weekly threshold -> 0 OT)
      const entries = [5, 6, 7].map((day, idx) =>
        makeTimeEntry(
          idx + 1,
          `2026-01-${String(day).padStart(2, '0')}T08:00:00Z`,
          `2026-01-${String(day).padStart(2, '0')}T18:00:00Z`,
          0,
        ),
      );
      const weeklyRule = makeRule({
        calculationMethod: OvertimeCalculationType.WEEKLY,
        thresholdHours: 40,
        maxHours: 60,
        rateMethod: OvertimeRateType.PERCENTAGE,
        rateValue: 150,
      });

      const results = calculateCollaboratorTimeEntriesPay({
        entries,
        contract: makeContract({ hourly_rate: 20 }),
        hourlyRate: 20,
        overtimeRules: [weeklyRule],
      });

      for (const r of results) {
        expect(r.regular_hours).toBe(10);
        expect(r.overtime_hours).toBe(0);
        expect(r.base_pay).toBe(200);
      }
    });

    it('seeds prior synced hours for incremental weekly overtime calculation', () => {
      const saturday = makeTimeEntry(
        6,
        '2026-01-10T08:00:00Z',
        '2026-01-10T16:00:00Z',
        0,
      ); // 8h
      const [calc] = calculateCollaboratorTimeEntriesPay({
        entries: [saturday],
        contract: makeContract({ hourly_rate: 20, working_hours_per_week: 40 }),
        hourlyRate: 20,
        overtimeRules: [],
        priorSyncedEntries: [
          {
            clock_in: new Date('2026-01-05T08:00:00Z'),
            net_worked_hours: 40,
            regular_hours: 40,
          },
        ],
      });

      expect(calc.regular_hours).toBe(0);
      expect(calc.overtime_hours).toBe(8);
      expect(calc.overtime_pay).toBe(240); // 8 * 20 * 1.5
    });
  });
});
