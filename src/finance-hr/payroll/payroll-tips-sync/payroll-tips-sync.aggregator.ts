import {
  roundCurrency,
  toDateOnly,
} from '../payroll-time-sync/payroll-time-sync.calculator';

export interface TipAllocationSourceRow {
  collaborator_id: number | string;
  amount: number | string;
}

export interface TipSettlementSourceRow {
  collaborator_id: number | string;
  total_amount: number | string;
}

export interface CollaboratorTipAggregate {
  collaborator_id: number;
  allocations_amount: number;
  settlements_amount: number;
  total_tips_amount: number;
}

/**
 * Computes inclusive UTC start timestamp and exclusive next-day UTC end timestamp
 * covering `[periodStart, periodEnd]` calendar dates in full.
 */
export function resolvePeriodTimestampBounds(
  periodStart: Date | string,
  periodEnd: Date | string,
): {
  periodStartDate: string;
  periodEndDate: string;
  periodStartUtc: Date;
  periodEndExclusiveUtc: Date;
} {
  const periodStartDate = toDateOnly(periodStart);
  const periodEndDate = toDateOnly(periodEnd);
  const periodStartUtc = new Date(`${periodStartDate}T00:00:00.000Z`);
  const periodEndExclusiveUtc = new Date(`${periodEndDate}T00:00:00.000Z`);
  periodEndExclusiveUtc.setUTCDate(periodEndExclusiveUtc.getUTCDate() + 1);

  return {
    periodStartDate,
    periodEndDate,
    periodStartUtc,
    periodEndExclusiveUtc,
  };
}

/**
 * Aggregates active `TipAllocation` and `TipSettlement` rows grouped by `collaborator_id`,
 * returning deterministic totals rounded to `roundingPrecision` decimals (clamped 0..2).
 */
export function aggregateTipsByCollaborator(params: {
  allocations: TipAllocationSourceRow[];
  settlements: TipSettlementSourceRow[];
  roundingPrecision?: number;
}): Map<number, CollaboratorTipAggregate> {
  const { allocations, settlements, roundingPrecision = 2 } = params;
  const buckets = new Map<
    number,
    { allocations: number; settlements: number }
  >();

  for (const row of allocations) {
    const collaboratorId = Number(row.collaborator_id);
    const amount = Number(row.amount);
    if (!Number.isInteger(collaboratorId) || collaboratorId <= 0) continue;
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const bucket = buckets.get(collaboratorId) ?? {
      allocations: 0,
      settlements: 0,
    };
    bucket.allocations += amount;
    buckets.set(collaboratorId, bucket);
  }

  for (const row of settlements) {
    const collaboratorId = Number(row.collaborator_id);
    const amount = Number(row.total_amount);
    if (!Number.isInteger(collaboratorId) || collaboratorId <= 0) continue;
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const bucket = buckets.get(collaboratorId) ?? {
      allocations: 0,
      settlements: 0,
    };
    bucket.settlements += amount;
    buckets.set(collaboratorId, bucket);
  }

  const aggregated = new Map<number, CollaboratorTipAggregate>();
  const sortedIds = Array.from(buckets.keys()).sort((a, b) => a - b);

  for (const collaboratorId of sortedIds) {
    const bucket = buckets.get(collaboratorId)!;
    const allocationsAmount = roundCurrency(
      bucket.allocations,
      roundingPrecision,
    );
    const settlementsAmount = roundCurrency(
      bucket.settlements,
      roundingPrecision,
    );
    const totalTipsAmount = roundCurrency(
      allocationsAmount + settlementsAmount,
      roundingPrecision,
    );

    aggregated.set(collaboratorId, {
      collaborator_id: collaboratorId,
      allocations_amount: allocationsAmount,
      settlements_amount: settlementsAmount,
      total_tips_amount: totalTipsAmount,
    });
  }

  return aggregated;
}
