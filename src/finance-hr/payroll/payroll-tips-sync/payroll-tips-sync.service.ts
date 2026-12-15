import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import { MerchantPayrollRule } from 'src/core/configuration/merchant-payroll-rule/entity/merchant-payroll-rule.entity';
import { Shift } from 'src/restaurant-operations/shift/shifts/entities/shift.entity';
import { TipAllocation } from 'src/restaurant-operations/tips/tip-allocations/entities/tip-allocation.entity';
import { TipAllocationRecordStatus } from 'src/restaurant-operations/tips/tip-allocations/constants/tip-allocation-record-status.enum';
import { TipSettlement } from 'src/restaurant-operations/tips/tip-settlements/entities/tip-settlement.entity';
import { SettlementMethod } from 'src/restaurant-operations/tips/tip-settlements/constants/settlement-method.enum';
import { SettlementStatus } from 'src/restaurant-operations/tips/tip-settlements/constants/settlement-status.enum';
import { TipRecordStatus } from 'src/restaurant-operations/tips/tips/constants/tip-record-status.enum';
import { TipStatus } from 'src/restaurant-operations/tips/tips/constants/tip-status.enum';
import { PayrollEntry } from '../payroll-entries/entities/payroll-entry.entity';
import { PayrollEntryResponseDto } from '../payroll-entries/dto/payroll-entry-response.dto';
import { PayrollRun } from '../payroll-runs/entities/payroll-run.entity';
import { PayrollRunStatus } from '../payroll-runs/constants/payroll-run-status.enum';
import {
  roundCurrency,
  toDateOnly,
} from '../payroll-time-sync/payroll-time-sync.calculator';
import {
  PayrollTipSyncAuditDetails,
  PayrollTipSyncEntryAuditItem,
  PayrollTipSyncLog,
  PayrollTipSyncSkippedAuditItem,
} from './entities/payroll-tip-sync-log.entity';
import { SyncPayrollTipsDto } from './dto/sync-payroll-tips.dto';
import { SyncPayrollTipsResponseDto } from './dto/sync-payroll-tips-response.dto';
import {
  TipAllocationSourceRow,
  TipSettlementSourceRow,
  aggregateTipsByCollaborator,
  resolvePeriodTimestampBounds,
} from './payroll-tips-sync.aggregator';

@Injectable()
export class PayrollTipsSyncService {
  constructor(private readonly dataSource: DataSource) {}

  private toPayrollEntryResponseDto(e: PayrollEntry): PayrollEntryResponseDto {
    return {
      id: e.id,
      payroll_run_id: e.payroll_run_id,
      collaborator_id: e.collaborator_id,
      base_pay: Number(e.base_pay),
      overtime_pay: Number(e.overtime_pay),
      double_overtime_pay: Number(e.double_overtime_pay),
      tips_amount: Number(e.tips_amount),
      bonuses: Number(e.bonuses),
      deductions: Number(e.deductions),
      gross_total: Number(e.gross_total),
      tax_total: Number(e.tax_total),
      net_total: Number(e.net_total),
      created_at: e.created_at?.toISOString() ?? '',
    };
  }

  private async loadActivePayrollRule(
    manager: EntityManager,
    merchantId: number,
    companyId: number,
  ): Promise<MerchantPayrollRule | null> {
    const repo = manager.getRepository(MerchantPayrollRule);
    const merchantRule = await repo.findOne({
      where: { merchant_id: merchantId, status: 'active' },
      order: { id: 'DESC' },
    });
    if (merchantRule) {
      return merchantRule;
    }

    return repo.findOne({
      where: {
        company: { id: companyId },
        merchant_id: IsNull(),
        status: 'active',
      },
      order: { id: 'DESC' },
    });
  }

  async sync(
    dto: SyncPayrollTipsDto,
    actorUserId: number,
    scopedMerchantId?: number,
  ): Promise<SyncPayrollTipsResponseDto> {
    const overrideExisting = dto.override_existing ?? false;
    const shiftFilter = dto.shift_id ?? null;

    return this.dataSource.transaction(async (manager) => {
      const payrollRunRepo = manager.getRepository(PayrollRun);
      const payrollEntryRepo = manager.getRepository(PayrollEntry);
      const shiftRepo = manager.getRepository(Shift);
      const tipAllocationRepo = manager.getRepository(TipAllocation);
      const tipSettlementRepo = manager.getRepository(TipSettlement);
      const auditRepo = manager.getRepository(PayrollTipSyncLog);

      // 1. Lock and validate target PayrollRun
      const payrollRun = await payrollRunRepo.findOne({
        where: { id: dto.payroll_run_id, deleted_at: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!payrollRun) {
        throw new NotFoundException(
          `Payroll run with ID ${dto.payroll_run_id} not found`,
        );
      }
      if (
        scopedMerchantId != null &&
        payrollRun.merchant_id !== scopedMerchantId
      ) {
        throw new ForbiddenException(
          'You can only access payroll data of your merchant',
        );
      }
      if (
        payrollRun.status === PayrollRunStatus.APPROVED ||
        payrollRun.status === PayrollRunStatus.PAID
      ) {
        throw new BadRequestException(
          `Cannot synchronize tips into a payroll run with status '${payrollRun.status}'`,
        );
      }

      const {
        periodStartDate,
        periodEndDate,
        periodStartUtc,
        periodEndExclusiveUtc,
      } = resolvePeriodTimestampBounds(
        payrollRun.period_start,
        payrollRun.period_end,
      );

      // 2. Validate optional shift filter
      if (shiftFilter != null) {
        const shift = await shiftRepo.findOne({
          where: { id: shiftFilter },
        });
        if (!shift) {
          throw new NotFoundException(`Shift with ID ${shiftFilter} not found`);
        }
        if (shift.merchantId !== payrollRun.merchant_id) {
          throw new BadRequestException(
            `Shift ${shiftFilter} does not belong to merchant ${payrollRun.merchant_id}`,
          );
        }
        const shiftDate = toDateOnly(new Date(shift.startTime));
        if (shiftDate < periodStartDate || shiftDate > periodEndDate) {
          throw new BadRequestException(
            `Shift ${shiftFilter} falls outside payroll run ${payrollRun.id} period (${periodStartDate} to ${periodEndDate})`,
          );
        }
      }

      // 3. Load merchant payroll rounding/negative-net rule
      const payrollRule = await this.loadActivePayrollRule(
        manager,
        payrollRun.merchant_id,
        payrollRun.company_id,
      );
      const roundingPrecision = payrollRule?.roundingPrecision ?? 2;
      const allowNegativePayroll = payrollRule?.allowNegativePayroll ?? true;

      // 4. Query active unsettled TipAllocation rows for merchant, period, and optional shift
      const allocationsQb = tipAllocationRepo
        .createQueryBuilder('allocation')
        .innerJoin('allocation.tip', 'tip')
        .innerJoin('allocation.shift', 'shift')
        .select('allocation.collaborator_id', 'collaborator_id')
        .addSelect('allocation.amount', 'amount')
        .where('tip.merchant_id = :merchantId', {
          merchantId: payrollRun.merchant_id,
        })
        .andWhere('tip.record_status = :tipActive', {
          tipActive: TipRecordStatus.ACTIVE,
        })
        .andWhere('tip.status NOT IN (:...settledStatuses)', {
          settledStatuses: [TipStatus.SETTLED, TipStatus.PAID_OUT],
        })
        .andWhere('allocation.record_status = :allocActive', {
          allocActive: TipAllocationRecordStatus.ACTIVE,
        })
        .andWhere('shift.startTime >= :periodStartUtc', { periodStartUtc })
        .andWhere('shift.startTime < :periodEndExclusiveUtc', {
          periodEndExclusiveUtc,
        });

      if (shiftFilter != null) {
        allocationsQb.andWhere('allocation.shift_id = :shiftId', {
          shiftId: shiftFilter,
        });
      }

      // 5. Query active payroll TipSettlement rows for merchant, period, and optional shift
      const settlementsQb = tipSettlementRepo
        .createQueryBuilder('settlement')
        .innerJoin('settlement.shift', 'shift')
        .select('settlement.collaborator_id', 'collaborator_id')
        .addSelect('settlement.total_amount', 'total_amount')
        .where('settlement.merchant_id = :merchantId', {
          merchantId: payrollRun.merchant_id,
        })
        .andWhere('settlement.status != :cancelledStatus', {
          cancelledStatus: SettlementStatus.CANCELLED,
        })
        .andWhere('settlement.settlement_method = :payrollMethod', {
          payrollMethod: SettlementMethod.PAYROLL,
        })
        .andWhere('shift.startTime >= :periodStartUtc', { periodStartUtc })
        .andWhere('shift.startTime < :periodEndExclusiveUtc', {
          periodEndExclusiveUtc,
        });

      if (shiftFilter != null) {
        settlementsQb.andWhere('settlement.shift_id = :shiftId', {
          shiftId: shiftFilter,
        });
      }

      const [allocations, settlements] = await Promise.all([
        allocationsQb.getRawMany<TipAllocationSourceRow>(),
        settlementsQb.getRawMany<TipSettlementSourceRow>(),
      ]);

      // 6. Aggregate total tips grouped by collaborator_id
      const aggregatedByCollaborator = aggregateTipsByCollaborator({
        allocations,
        settlements,
        roundingPrecision,
      });
      const aggregatedCollaboratorIds = Array.from(
        aggregatedByCollaborator.keys(),
      );

      // 7. Bulk load and update matching active PayrollEntry records inside the transaction
      const matchingEntries =
        aggregatedCollaboratorIds.length > 0
          ? await payrollEntryRepo.find({
              where: {
                payroll_run_id: payrollRun.id,
                collaborator_id: In(aggregatedCollaboratorIds),
                deleted_at: IsNull(),
              },
              order: { collaborator_id: 'ASC', id: 'ASC' },
              lock: { mode: 'pessimistic_write' },
            })
          : [];

      const matchedCollaboratorIds = new Set(
        matchingEntries.map((entry) => entry.collaborator_id),
      );
      const unmatchedCollaboratorIds = aggregatedCollaboratorIds.filter(
        (id) => !matchedCollaboratorIds.has(id),
      );

      const entriesToSave: PayrollEntry[] = [];
      const updatedAuditItems: PayrollTipSyncEntryAuditItem[] = [];
      const skippedAuditItems: PayrollTipSyncSkippedAuditItem[] = [];
      let totalTipsSynced = 0;

      for (const entry of matchingEntries) {
        const agg = aggregatedByCollaborator.get(entry.collaborator_id);
        if (!agg) continue;

        const previousTips = Number(entry.tips_amount);
        const previousGross = Number(entry.gross_total);
        const previousNet = Number(entry.net_total);

        if (!overrideExisting && previousTips > 0) {
          skippedAuditItems.push({
            payroll_entry_id: entry.id,
            collaborator_id: entry.collaborator_id,
            existing_tips_amount: previousTips,
            aggregated_tips_amount: agg.total_tips_amount,
            reason: 'existing_tips_preserved',
          });
          continue;
        }

        const nextTips = agg.total_tips_amount;
        const nextGross = roundCurrency(
          Number(entry.base_pay) +
            Number(entry.overtime_pay) +
            Number(entry.double_overtime_pay) +
            nextTips +
            Number(entry.bonuses),
          roundingPrecision,
        );
        const rawNextNet = roundCurrency(
          nextGross - Number(entry.deductions) - Number(entry.tax_total),
          roundingPrecision,
        );
        const nextNet = allowNegativePayroll
          ? rawNextNet
          : Math.max(0, rawNextNet);

        entry.tips_amount = nextTips;
        entry.gross_total = nextGross;
        entry.net_total = nextNet;
        entriesToSave.push(entry);

        totalTipsSynced = roundCurrency(
          totalTipsSynced + nextTips,
          roundingPrecision,
        );

        updatedAuditItems.push({
          payroll_entry_id: entry.id,
          collaborator_id: entry.collaborator_id,
          previous_tips_amount: previousTips,
          new_tips_amount: nextTips,
          previous_gross_total: previousGross,
          new_gross_total: nextGross,
          previous_net_total: previousNet,
          new_net_total: nextNet,
          allocations_amount: agg.allocations_amount,
          settlements_amount: agg.settlements_amount,
        });
      }

      const savedEntries =
        entriesToSave.length > 0
          ? await payrollEntryRepo.save(entriesToSave)
          : [];

      // 8. Record immutable audit trail entry within the same transaction
      const auditDetails: PayrollTipSyncAuditDetails = {
        updated_entries: updatedAuditItems,
        skipped_entries: skippedAuditItems,
        unmatched_collaborator_ids: unmatchedCollaboratorIds,
      };

      const auditLog = auditRepo.create({
        payroll_run_id: payrollRun.id,
        merchant_id: payrollRun.merchant_id,
        shift_id: shiftFilter,
        executed_by_user_id: actorUserId,
        override_existing: overrideExisting,
        allocations_count: allocations.length,
        settlements_count: settlements.length,
        entries_updated_count: savedEntries.length,
        entries_skipped_count: skippedAuditItems.length,
        total_tips_synced: totalTipsSynced,
        details: auditDetails,
      });
      const savedAuditLog = await auditRepo.save(auditLog);

      return {
        statusCode: 201,
        message: 'Payroll tips synchronized successfully',
        data: {
          payroll_run_id: payrollRun.id,
          merchant_id: payrollRun.merchant_id,
          shift_id: shiftFilter,
          override_existing: overrideExisting,
          updated_entries: savedEntries.map((e) =>
            this.toPayrollEntryResponseDto(e),
          ),
          skipped_entries: skippedAuditItems,
          summary: {
            allocations_processed: allocations.length,
            settlements_processed: settlements.length,
            entries_updated: savedEntries.length,
            entries_skipped: skippedAuditItems.length,
            unmatched_collaborator_ids: unmatchedCollaboratorIds,
            total_tips_synced: totalTipsSynced,
          },
          audit: {
            audit_log_id: savedAuditLog.id,
            executed_by_user_id: savedAuditLog.executed_by_user_id,
            executed_at:
              savedAuditLog.executed_at?.toISOString() ??
              new Date().toISOString(),
          },
        },
      };
    });
  }
}
