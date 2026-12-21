import { OvertimeCalculationType } from 'src/core/configuration/constants/overtime-calculation-type.enum';
import { OvertimeRateType } from 'src/core/configuration/constants/overtime-rate-type.enum';
import { MerchantOvertimeRule } from 'src/core/configuration/merchant-overtime-rule/entity/merchant-overtime-rule.entity';
import { PayFrequency } from 'src/finance-hr/hr/collaborator-contracts/constants/pay-frequency.enum';
import { CollaboratorContract } from 'src/finance-hr/hr/collaborator-contracts/entities/collaborator-contract.entity';
import { DAILY_OVERTIME_THRESHOLD_HOURS } from 'src/finance-hr/hr/collaborator-time-entries/collaborator-time-entries.service';
import { TimeEntry } from 'src/finance-hr/hr/collaborator-time-entries/entities/time-entry.entity';

export const DEFAULT_DAILY_DOUBLE_OVERTIME_THRESHOLD_HOURS = 12;
export const DEFAULT_WEEKLY_OVERTIME_THRESHOLD_HOURS = 40;
export const DEFAULT_OVERTIME_MULTIPLIER = 1.5;
export const DEFAULT_DOUBLE_OVERTIME_MULTIPLIER = 2.0;

export interface TimeEntryPayCalculation {
  time_entry_id: number;
  collaborator_id: number;
  net_worked_hours: number;
  regular_hours: number;
  overtime_hours: number;
  double_overtime_hours: number;
  hourly_rate: number;
  base_pay: number;
  overtime_pay: number;
  double_overtime_pay: number;
}

export interface PriorSyncedHoursSeed {
  clock_in: Date;
  net_worked_hours: number;
  regular_hours: number;
}

/** Formats a Date or ISO date string into YYYY-MM-DD (UTC). */
export function toDateOnly(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString().split('T')[0];
  }
  return String(value).split('T')[0];
}

/** Computes ISO-8601 week key (`YYYY-Www`) from a `YYYY-MM-DD` calendar date string. */
export function getIsoWeekKey(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7; // Monday = 1 .. Sunday = 7
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(
    ((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  );
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/** Returns true if a `YYYY-MM-DD` date falls on Saturday or Sunday (UTC). */
export function isWeekendDate(dateStr: string): boolean {
  const [y, m, d] = dateStr.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 || day === 6;
}

/** Rounds a currency value to `precision` decimal places (clamped to 0..2 for DB decimal(12,2)). */
export function roundCurrency(value: number, precision = 2): number {
  const safePrecision = Math.max(0, Math.min(2, Math.trunc(precision)));
  const factor = Math.pow(10, safePrecision);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/** Rounds hours to 2 decimal places (matching DB decimal(6,2)). */
export function roundHours(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Computes net worked hours from clock-in, clock-out, and unpaid break minutes. */
export function computeNetWorkedHours(
  clockIn: Date,
  clockOut: Date,
  breakMinutes: number,
): number {
  const rawHours = (clockOut.getTime() - clockIn.getTime()) / 3_600_000;
  const net = Math.max(0, rawHours - Math.max(0, breakMinutes || 0) / 60);
  return roundHours(net);
}

/**
 * Resolves the collaborator's effective hourly rate from their active contract.
 * Uses `hourly_rate` when > 0; otherwise derives it from `base_salary`, `pay_frequency`,
 * and `working_hours_per_week`.
 */
export function resolveHourlyRate(
  contract: Pick<
    CollaboratorContract,
    'hourly_rate' | 'base_salary' | 'pay_frequency' | 'working_hours_per_week'
  >,
): number | null {
  const hourly = Number(contract.hourly_rate);
  if (Number.isFinite(hourly) && hourly > 0) {
    return hourly;
  }

  const salary = Number(contract.base_salary);
  if (!Number.isFinite(salary) || salary <= 0) {
    return null;
  }

  const weeklyHours =
    Number(contract.working_hours_per_week) > 0
      ? Number(contract.working_hours_per_week)
      : DEFAULT_WEEKLY_OVERTIME_THRESHOLD_HOURS;

  switch (contract.pay_frequency) {
    case PayFrequency.HOURLY:
      return salary;
    case PayFrequency.WEEKLY:
      return roundCurrency(salary / weeklyHours, 2);
    case PayFrequency.BIWEEKLY:
      return roundCurrency(salary / (weeklyHours * 2), 2);
    case PayFrequency.MONTHLY:
    default:
      return roundCurrency(salary / ((weeklyHours * 52) / 12), 2);
  }
}

/** Computes the effective hourly pay rate for an overtime tier from a MerchantOvertimeRule. */
export function computeOvertimeHourlyRate(
  hourlyRate: number,
  rule: Pick<MerchantOvertimeRule, 'rateMethod' | 'rateValue'> | undefined,
  fallbackMultiplier: number,
): number {
  if (!rule) {
    return hourlyRate * fallbackMultiplier;
  }

  const value = Number(rule.rateValue);
  switch (rule.rateMethod) {
    case OvertimeRateType.PERCENTAGE:
      return hourlyRate * (value / 100);
    case OvertimeRateType.MULTIPLIER:
      return hourlyRate * value;
    case OvertimeRateType.FIXED_AMOUNT:
      return value;
    default:
      return hourlyRate * fallbackMultiplier;
  }
}

interface ResolvedThresholdPolicy {
  dailyOtThreshold: number | null;
  dailyDoubleOtThreshold: number | null;
  dailyOtRate: number;
  dailyDoubleOtRate: number;
  weeklyOtThreshold: number | null;
  weeklyDoubleOtThreshold: number | null;
  weeklyOtRate: number;
  weeklyDoubleOtRate: number;
}

/**
 * Resolves effective daily and weekly overtime thresholds and rates for a specific
 * collaborator and calendar day, combining active `MerchantOvertimeRule` entries with
 * the collaborator's contract multipliers as defaults.
 */
function resolveOvertimePolicy(
  hourlyRate: number,
  contract: Pick<
    CollaboratorContract,
    | 'working_hours_per_week'
    | 'overtime_multiplier'
    | 'double_overtime_multiplier'
  >,
  rules: MerchantOvertimeRule[],
  weekend: boolean,
): ResolvedThresholdPolicy {
  const contractOtMult =
    Number(contract.overtime_multiplier) > 0
      ? Number(contract.overtime_multiplier)
      : DEFAULT_OVERTIME_MULTIPLIER;
  const contractDoubleOtMult =
    Number(contract.double_overtime_multiplier) > 0
      ? Number(contract.double_overtime_multiplier)
      : DEFAULT_DOUBLE_OVERTIME_MULTIPLIER;
  const contractWeeklyHours =
    Number(contract.working_hours_per_week) > 0
      ? Number(contract.working_hours_per_week)
      : DEFAULT_WEEKLY_OVERTIME_THRESHOLD_HOURS;

  const applicableRules = rules.filter((r) => !weekend || r.appliesOnWeekends);

  const dailyRules = applicableRules
    .filter(
      (r) =>
        r.calculationMethod === OvertimeCalculationType.DAILY &&
        r.thresholdHours != null &&
        r.thresholdHours >= 0,
    )
    .sort(
      (a, b) =>
        Number(a.thresholdHours) - Number(b.thresholdHours) ||
        a.priority - b.priority ||
        a.id - b.id,
    );

  const weeklyRules = applicableRules
    .filter(
      (r) =>
        r.calculationMethod === OvertimeCalculationType.WEEKLY &&
        r.thresholdHours != null &&
        r.thresholdHours >= 0,
    )
    .sort(
      (a, b) =>
        Number(a.thresholdHours) - Number(b.thresholdHours) ||
        a.priority - b.priority ||
        a.id - b.id,
    );

  const hasAnyConfiguredRule = dailyRules.length > 0 || weeklyRules.length > 0;

  let dailyOtThreshold: number | null = null;
  let dailyDoubleOtThreshold: number | null = null;
  let dailyOtRate = hourlyRate * contractOtMult;
  let dailyDoubleOtRate = hourlyRate * contractDoubleOtMult;

  if (dailyRules.length >= 2) {
    const primary = dailyRules[0];
    const secondary = dailyRules[1];
    dailyOtThreshold = Number(primary.thresholdHours);
    dailyDoubleOtThreshold = Number(secondary.thresholdHours);
    dailyOtRate = computeOvertimeHourlyRate(
      hourlyRate,
      primary,
      contractOtMult,
    );
    dailyDoubleOtRate = computeOvertimeHourlyRate(
      hourlyRate,
      secondary,
      contractDoubleOtMult,
    );
  } else if (dailyRules.length === 1) {
    const primary = dailyRules[0];
    dailyOtThreshold = Number(primary.thresholdHours);
    dailyOtRate = computeOvertimeHourlyRate(
      hourlyRate,
      primary,
      contractOtMult,
    );
    if (
      primary.maxHours != null &&
      Number(primary.maxHours) > dailyOtThreshold
    ) {
      dailyDoubleOtThreshold = Number(primary.maxHours);
      dailyDoubleOtRate = hourlyRate * contractDoubleOtMult;
    }
  } else if (!hasAnyConfiguredRule) {
    dailyOtThreshold = DAILY_OVERTIME_THRESHOLD_HOURS;
    dailyDoubleOtThreshold = DEFAULT_DAILY_DOUBLE_OVERTIME_THRESHOLD_HOURS;
  }

  let weeklyOtThreshold: number | null = contractWeeklyHours;
  let weeklyDoubleOtThreshold: number | null = null;
  let weeklyOtRate = hourlyRate * contractOtMult;
  let weeklyDoubleOtRate = hourlyRate * contractDoubleOtMult;

  if (weeklyRules.length >= 2) {
    const primary = weeklyRules[0];
    const secondary = weeklyRules[1];
    weeklyOtThreshold = Number(primary.thresholdHours);
    weeklyDoubleOtThreshold = Number(secondary.thresholdHours);
    weeklyOtRate = computeOvertimeHourlyRate(
      hourlyRate,
      primary,
      contractOtMult,
    );
    weeklyDoubleOtRate = computeOvertimeHourlyRate(
      hourlyRate,
      secondary,
      contractDoubleOtMult,
    );
  } else if (weeklyRules.length === 1) {
    const primary = weeklyRules[0];
    weeklyOtThreshold = Number(primary.thresholdHours);
    weeklyOtRate = computeOvertimeHourlyRate(
      hourlyRate,
      primary,
      contractOtMult,
    );
    if (
      primary.maxHours != null &&
      Number(primary.maxHours) > weeklyOtThreshold
    ) {
      weeklyDoubleOtThreshold = Number(primary.maxHours);
      weeklyDoubleOtRate = hourlyRate * contractDoubleOtMult;
    }
  }

  return {
    dailyOtThreshold,
    dailyDoubleOtThreshold,
    dailyOtRate,
    dailyDoubleOtRate,
    weeklyOtThreshold,
    weeklyDoubleOtThreshold,
    weeklyOtRate,
    weeklyDoubleOtRate,
  };
}

/** Splits an incremental hour block `[prev, prev + added]` across regular, OT, and double-OT bands. */
function partitionInterval(
  prevHours: number,
  addedHours: number,
  otThreshold: number | null,
  doubleOtThreshold: number | null,
): { regular: number; overtime: number; doubleOvertime: number } {
  if (addedHours <= 0 || otThreshold == null) {
    return { regular: addedHours, overtime: 0, doubleOvertime: 0 };
  }

  const start = prevHours;
  const end = prevHours + addedHours;

  const regularEnd = Math.min(end, otThreshold);
  const regular = Math.max(0, regularEnd - start);

  let overtime = 0;
  let doubleOvertime = 0;

  if (doubleOtThreshold != null && doubleOtThreshold > otThreshold) {
    const otStart = Math.max(start, otThreshold);
    const otEnd = Math.min(end, doubleOtThreshold);
    overtime = Math.max(0, otEnd - otStart);

    const doubleStart = Math.max(start, doubleOtThreshold);
    doubleOvertime = Math.max(0, end - doubleStart);
  } else {
    const otStart = Math.max(start, otThreshold);
    overtime = Math.max(0, end - otStart);
  }

  return { regular, overtime, doubleOvertime };
}

/**
 * Calculates regular, overtime, and double-overtime hours and corresponding pay amounts
 * for a single collaborator's verified time entries within a payroll run.
 *
 * Entries are processed chronologically so cumulative daily and weekly thresholds are
 * evaluated accurately across multiple punches on the same day or week without pyramiding.
 */
export function calculateCollaboratorTimeEntriesPay(params: {
  entries: TimeEntry[];
  contract: CollaboratorContract;
  hourlyRate: number;
  overtimeRules: MerchantOvertimeRule[];
  priorSyncedEntries?: PriorSyncedHoursSeed[];
  roundingPrecision?: number;
}): TimeEntryPayCalculation[] {
  const {
    entries,
    contract,
    hourlyRate,
    overtimeRules,
    priorSyncedEntries = [],
    roundingPrecision = 2,
  } = params;

  const dailyCumulative = new Map<string, number>();
  const weeklyRegularCumulative = new Map<string, number>();

  for (const prior of priorSyncedEntries) {
    const dayKey = toDateOnly(new Date(prior.clock_in));
    const weekKey = getIsoWeekKey(dayKey);
    dailyCumulative.set(
      dayKey,
      (dailyCumulative.get(dayKey) ?? 0) + Number(prior.net_worked_hours),
    );
    weeklyRegularCumulative.set(
      weekKey,
      (weeklyRegularCumulative.get(weekKey) ?? 0) + Number(prior.regular_hours),
    );
  }

  const sorted = [...entries].sort(
    (a, b) =>
      new Date(a.clock_in).getTime() - new Date(b.clock_in).getTime() ||
      a.id - b.id,
  );

  const results: TimeEntryPayCalculation[] = [];

  for (const entry of sorted) {
    const clockIn = new Date(entry.clock_in);
    const clockOut = new Date(entry.clock_out as Date);
    const netHours = computeNetWorkedHours(
      clockIn,
      clockOut,
      entry.break_minutes,
    );

    const dayKey = toDateOnly(clockIn);
    const weekKey = getIsoWeekKey(dayKey);
    const weekend = isWeekendDate(dayKey);

    const policy = resolveOvertimePolicy(
      hourlyRate,
      contract,
      overtimeRules,
      weekend,
    );

    const prevDaily = dailyCumulative.get(dayKey) ?? 0;
    const dailySplit = partitionInterval(
      prevDaily,
      netHours,
      policy.dailyOtThreshold,
      policy.dailyDoubleOtThreshold,
    );
    dailyCumulative.set(dayKey, prevDaily + netHours);

    // Apply weekly threshold only to hours that remained regular after daily evaluation
    // (avoids pyramiding daily overtime into weekly overtime).
    const prevWeeklyRegular = weeklyRegularCumulative.get(weekKey) ?? 0;
    const weeklySplit = partitionInterval(
      prevWeeklyRegular,
      dailySplit.regular,
      policy.weeklyOtThreshold,
      policy.weeklyDoubleOtThreshold,
    );
    weeklyRegularCumulative.set(
      weekKey,
      prevWeeklyRegular + dailySplit.regular,
    );

    const regularHours = roundHours(weeklySplit.regular);
    const dailyOtHours = roundHours(dailySplit.overtime);
    const weeklyOtHours = roundHours(weeklySplit.overtime);
    const totalOtHours = roundHours(dailyOtHours + weeklyOtHours);

    const dailyDoubleOtHours = roundHours(dailySplit.doubleOvertime);
    const weeklyDoubleOtHours = roundHours(weeklySplit.doubleOvertime);
    const totalDoubleOtHours = roundHours(
      dailyDoubleOtHours + weeklyDoubleOtHours,
    );

    const basePay = roundCurrency(regularHours * hourlyRate, roundingPrecision);
    const overtimePay = roundCurrency(
      dailyOtHours * policy.dailyOtRate + weeklyOtHours * policy.weeklyOtRate,
      roundingPrecision,
    );
    const doubleOvertimePay = roundCurrency(
      dailyDoubleOtHours * policy.dailyDoubleOtRate +
        weeklyDoubleOtHours * policy.weeklyDoubleOtRate,
      roundingPrecision,
    );

    results.push({
      time_entry_id: entry.id,
      collaborator_id: entry.collaborator_id,
      net_worked_hours: netHours,
      regular_hours: regularHours,
      overtime_hours: totalOtHours,
      double_overtime_hours: totalDoubleOtHours,
      hourly_rate: roundCurrency(hourlyRate, 2),
      base_pay: basePay,
      overtime_pay: overtimePay,
      double_overtime_pay: doubleOvertimePay,
    });
  }

  return results;
}
