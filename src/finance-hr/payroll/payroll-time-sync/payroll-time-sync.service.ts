import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DataSource,
  EntityManager,
  In,
  IsNull,
  QueryFailedError,
} from 'typeorm';
import { PayrollRun } from '../payroll-runs/entities/payroll-run.entity';
import { PayrollRunStatus } from '../payroll-runs/constants/payroll-run-status.enum';
import { PayrollEntry } from '../payroll-entries/entities/payroll-entry.entity';
import { PayrollEntryResponseDto } from '../payroll-entries/dto/payroll-entry-response.dto';
import { TimeEntry } from '../../hr/collaborator-time-entries/entities/time-entry.entity';
import { CollaboratorContract } from '../../hr/collaborator-contracts/entities/collaborator-contract.entity';
import { MerchantOvertimeRule } from 'src/core/configuration/merchant-overtime-rule/entity/merchant-overtime-rule.entity';
import { MerchantPayrollRule } from 'src/core/configuration/merchant-payroll-rule/entity/merchant-payroll-rule.entity';
import { PayrollTimeSyncEntry } from './entities/payroll-time-sync-entry.entity';
import { ConvertTimeSyncDto } from './dto/convert-time-sync.dto';
import { ConvertTimeSyncResponseDto } from './dto/convert-time-sync-response.dto';
import {
  PriorSyncedHoursSeed,
  TimeEntryPayCalculation,
  calculateCollaboratorTimeEntriesPay,
  resolveHourlyRate,
  roundCurrency,
  roundHours,
  toDateOnly,
} from './payroll-time-sync.calculator';

@Injectable()
export class PayrollTimeSyncService {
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

  private isUniqueConstraintViolation(err: unknown): boolean {
    if (!(err instanceof QueryFailedError)) return false;
    const driverError = (
      err as QueryFailedError & { driverError?: { code?: string } }
    ).driverError;
    return driverError?.code === '23505';
  }

  private async loadActiveOvertimeRules(
    manager: EntityManager,
    merchantId: number,
    companyId: number,
  ): Promise<MerchantOvertimeRule[]> {
    const repo = manager.getRepository(MerchantOvertimeRule);
    const merchantRules = await repo.find({
      where: { merchant_id: merchantId, status: 'active' },
      order: { priority: 'ASC', id: 'ASC' },
    });
    if (merchantRules.length > 0) {
      return merchantRules;
    }

    return repo.find({
      where: {
        company: { id: companyId },
        merchant_id: IsNull(),
        status: 'active',
      },
      order: { priority: 'ASC', id: 'ASC' },
    });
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

  private pickActiveContractForPeriod(
    contracts: CollaboratorContract[],
    periodStart: string,
    periodEnd: string,
  ): CollaboratorContract | undefined {
    const overlapping = contracts.find((c) => {
      const start = toDateOnly(c.start_date);
      const end = c.end_date ? toDateOnly(c.end_date) : null;
      return start <= periodEnd && (end === null || end >= periodStart);
    });
    return overlapping ?? contracts[0];
  }

  async convert(
    dto: ConvertTimeSyncDto,
    scopedMerchantId?: number,
  ): Promise<ConvertTimeSyncResponseDto> {
    if (scopedMerchantId != null && dto.merchant_id !== scopedMerchantId) {
      throw new ForbiddenException(
        'You can only access payroll data of your merchant',
      );
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const payrollRunRepo = manager.getRepository(PayrollRun);
        const payrollEntryRepo = manager.getRepository(PayrollEntry);
        const timeEntryRepo = manager.getRepository(TimeEntry);
        const contractRepo = manager.getRepository(CollaboratorContract);
        const syncRepo = manager.getRepository(PayrollTimeSyncEntry);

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
        if (payrollRun.merchant_id !== dto.merchant_id) {
          throw new BadRequestException(
            `Payroll run ${dto.payroll_run_id} does not belong to merchant ${dto.merchant_id}`,
          );
        }
        if (
          payrollRun.status === PayrollRunStatus.APPROVED ||
          payrollRun.status === PayrollRunStatus.PAID
        ) {
          throw new BadRequestException(
            `Cannot convert time entries into a payroll run with status '${payrollRun.status}'`,
          );
        }

        // 2. Load and validate selected TimeEntry records
        const timeEntries = await timeEntryRepo.find({
          where: { id: In(dto.time_entry_ids) },
        });

        const foundIds = new Set(timeEntries.map((e) => e.id));
        const missingIds = dto.time_entry_ids.filter((id) => !foundIds.has(id));
        if (missingIds.length > 0) {
          throw new BadRequestException(
            `Time entries not found: [${missingIds.join(', ')}]`,
          );
        }

        const wrongMerchantIds = timeEntries
          .filter((e) => e.merchant_id !== dto.merchant_id)
          .map((e) => e.id);
        if (wrongMerchantIds.length > 0) {
          throw new BadRequestException(
            `Time entries [${wrongMerchantIds.join(', ')}] do not match merchant ${dto.merchant_id} for payroll run ${dto.payroll_run_id}`,
          );
        }

        const openPunchIds = timeEntries
          .filter(
            (e) =>
              !e.clock_out ||
              new Date(e.clock_out).getTime() <= new Date(e.clock_in).getTime(),
          )
          .map((e) => e.id);
        if (openPunchIds.length > 0) {
          throw new BadRequestException(
            `Time entries [${openPunchIds.join(', ')}] do not have a valid clock_out timestamp`,
          );
        }

        const unapprovedIds = timeEntries
          .filter((e) => !e.approved)
          .map((e) => e.id);
        if (unapprovedIds.length > 0) {
          throw new BadRequestException(
            `Time entries [${unapprovedIds.join(', ')}] are not verified/approved for payroll conversion`,
          );
        }

        const periodStart = toDateOnly(payrollRun.period_start);
        const periodEnd = toDateOnly(payrollRun.period_end);
        const outOfPeriodIds = timeEntries
          .filter((e) => {
            const entryDate = toDateOnly(new Date(e.clock_in));
            return entryDate < periodStart || entryDate > periodEnd;
          })
          .map((e) => e.id);
        if (outOfPeriodIds.length > 0) {
          throw new BadRequestException(
            `Time entries [${outOfPeriodIds.join(', ')}] do not match payroll run ${dto.payroll_run_id} period (${periodStart} to ${periodEnd})`,
          );
        }

        // 3. Idempotency Guard: reject already-converted time entries in this payroll run
        const existingSyncs = await syncRepo.find({
          where: {
            payroll_run_id: dto.payroll_run_id,
            time_entry_id: In(dto.time_entry_ids),
          },
        });
        if (existingSyncs.length > 0) {
          const duplicateIds = existingSyncs
            .map((s) => s.time_entry_id)
            .sort((a, b) => a - b);
          throw new ConflictException(
            `Time entries [${duplicateIds.join(', ')}] have already been converted for payroll run ${dto.payroll_run_id}`,
          );
        }

        // 4. Load merchant overtime and payroll configuration rules
        const [overtimeRules, payrollRule] = await Promise.all([
          this.loadActiveOvertimeRules(
            manager,
            dto.merchant_id,
            payrollRun.company_id,
          ),
          this.loadActivePayrollRule(
            manager,
            dto.merchant_id,
            payrollRun.company_id,
          ),
        ]);
        const roundingPrecision = payrollRule?.roundingPrecision ?? 2;
        const allowNegativePayroll = payrollRule?.allowNegativePayroll ?? true;

        // 5. Group verified time entries by collaborator
        const entriesByCollaborator = new Map<number, TimeEntry[]>();
        for (const entry of timeEntries) {
          const list = entriesByCollaborator.get(entry.collaborator_id) ?? [];
          list.push(entry);
          entriesByCollaborator.set(entry.collaborator_id, list);
        }
        const collaboratorIds = Array.from(entriesByCollaborator.keys()).sort(
          (a, b) => a - b,
        );

        // 6. Load active contracts and prior synced time entries for these collaborators
        const [allContracts, priorSyncRows] = await Promise.all([
          contractRepo.find({
            where: {
              collaborator_id: In(collaboratorIds),
              merchant_id: dto.merchant_id,
              active: true,
            },
            order: { start_date: 'DESC', id: 'DESC' },
          }),
          syncRepo.find({
            where: {
              payroll_run_id: dto.payroll_run_id,
              collaborator_id: In(collaboratorIds),
            },
            relations: ['timeEntry'],
          }),
        ]);

        const contractsByCollaborator = new Map<
          number,
          CollaboratorContract[]
        >();
        for (const contract of allContracts) {
          const list =
            contractsByCollaborator.get(contract.collaborator_id) ?? [];
          list.push(contract);
          contractsByCollaborator.set(contract.collaborator_id, list);
        }

        const priorByCollaborator = new Map<number, PriorSyncedHoursSeed[]>();
        for (const row of priorSyncRows) {
          if (!row.timeEntry) continue;
          const list = priorByCollaborator.get(row.collaborator_id) ?? [];
          list.push({
            clock_in: new Date(row.timeEntry.clock_in),
            net_worked_hours: Number(row.net_worked_hours),
            regular_hours: Number(row.regular_hours),
          });
          priorByCollaborator.set(row.collaborator_id, list);
        }

        // 7. Calculate pay, upsert active PayrollEntry, and persist sync ledger rows
        const updatedEntries: PayrollEntry[] = [];
        const syncRecordsToInsert: PayrollTimeSyncEntry[] = [];
        let payrollEntriesCreated = 0;
        let payrollEntriesUpdated = 0;

        let totalRegularHours = 0;
        let totalOvertimeHours = 0;
        let totalDoubleOvertimeHours = 0;
        let totalBasePay = 0;
        let totalOvertimePay = 0;
        let totalDoubleOvertimePay = 0;

        for (const collaboratorId of collaboratorIds) {
          const collaboratorContracts =
            contractsByCollaborator.get(collaboratorId) ?? [];
          const contract = this.pickActiveContractForPeriod(
            collaboratorContracts,
            periodStart,
            periodEnd,
          );
          if (!contract) {
            throw new BadRequestException(
              `Collaborator ${collaboratorId} does not have an active contract for merchant ${dto.merchant_id}`,
            );
          }

          const hourlyRate = resolveHourlyRate(contract);
          if (hourlyRate == null) {
            throw new BadRequestException(
              `Collaborator ${collaboratorId} contract does not have a valid hourly rate`,
            );
          }

          const collaboratorEntries =
            entriesByCollaborator.get(collaboratorId) ?? [];
          const calculations: TimeEntryPayCalculation[] =
            calculateCollaboratorTimeEntriesPay({
              entries: collaboratorEntries,
              contract,
              hourlyRate,
              overtimeRules,
              priorSyncedEntries: priorByCollaborator.get(collaboratorId) ?? [],
              roundingPrecision,
            });

          const addedBasePay = roundCurrency(
            calculations.reduce((sum, c) => sum + c.base_pay, 0),
            roundingPrecision,
          );
          const addedOvertimePay = roundCurrency(
            calculations.reduce((sum, c) => sum + c.overtime_pay, 0),
            roundingPrecision,
          );
          const addedDoubleOvertimePay = roundCurrency(
            calculations.reduce((sum, c) => sum + c.double_overtime_pay, 0),
            roundingPrecision,
          );

          totalRegularHours = roundHours(
            totalRegularHours +
              calculations.reduce((sum, c) => sum + c.regular_hours, 0),
          );
          totalOvertimeHours = roundHours(
            totalOvertimeHours +
              calculations.reduce((sum, c) => sum + c.overtime_hours, 0),
          );
          totalDoubleOvertimeHours = roundHours(
            totalDoubleOvertimeHours +
              calculations.reduce((sum, c) => sum + c.double_overtime_hours, 0),
          );
          totalBasePay = roundCurrency(
            totalBasePay + addedBasePay,
            roundingPrecision,
          );
          totalOvertimePay = roundCurrency(
            totalOvertimePay + addedOvertimePay,
            roundingPrecision,
          );
          totalDoubleOvertimePay = roundCurrency(
            totalDoubleOvertimePay + addedDoubleOvertimePay,
            roundingPrecision,
          );

          const existingEntry = await payrollEntryRepo.findOne({
            where: {
              payroll_run_id: dto.payroll_run_id,
              collaborator_id: collaboratorId,
              deleted_at: IsNull(),
            },
          });

          let savedEntry: PayrollEntry;
          if (existingEntry) {
            payrollEntriesUpdated += 1;
            const nextBasePay = roundCurrency(
              Number(existingEntry.base_pay) + addedBasePay,
              roundingPrecision,
            );
            const nextOvertimePay = roundCurrency(
              Number(existingEntry.overtime_pay) + addedOvertimePay,
              roundingPrecision,
            );
            const nextDoubleOvertimePay = roundCurrency(
              Number(existingEntry.double_overtime_pay) +
                addedDoubleOvertimePay,
              roundingPrecision,
            );
            const grossTotal = roundCurrency(
              nextBasePay +
                nextOvertimePay +
                nextDoubleOvertimePay +
                Number(existingEntry.tips_amount) +
                Number(existingEntry.bonuses),
              roundingPrecision,
            );
            const rawNetTotal = roundCurrency(
              grossTotal -
                Number(existingEntry.deductions) -
                Number(existingEntry.tax_total),
              roundingPrecision,
            );

            existingEntry.base_pay = nextBasePay;
            existingEntry.overtime_pay = nextOvertimePay;
            existingEntry.double_overtime_pay = nextDoubleOvertimePay;
            existingEntry.gross_total = grossTotal;
            existingEntry.net_total = allowNegativePayroll
              ? rawNetTotal
              : Math.max(0, rawNetTotal);

            savedEntry = await payrollEntryRepo.save(existingEntry);
          } else {
            payrollEntriesCreated += 1;
            const grossTotal = roundCurrency(
              addedBasePay + addedOvertimePay + addedDoubleOvertimePay,
              roundingPrecision,
            );
            const newEntry = payrollEntryRepo.create({
              payroll_run_id: dto.payroll_run_id,
              collaborator_id: collaboratorId,
              base_pay: addedBasePay,
              overtime_pay: addedOvertimePay,
              double_overtime_pay: addedDoubleOvertimePay,
              tips_amount: 0,
              bonuses: 0,
              deductions: 0,
              gross_total: grossTotal,
              tax_total: 0,
              net_total: allowNegativePayroll
                ? grossTotal
                : Math.max(0, grossTotal),
            });
            savedEntry = await payrollEntryRepo.save(newEntry);
          }

          updatedEntries.push(savedEntry);

          for (const calc of calculations) {
            syncRecordsToInsert.push(
              syncRepo.create({
                payroll_run_id: dto.payroll_run_id,
                payroll_entry_id: savedEntry.id,
                time_entry_id: calc.time_entry_id,
                merchant_id: dto.merchant_id,
                collaborator_id: collaboratorId,
                net_worked_hours: calc.net_worked_hours,
                regular_hours: calc.regular_hours,
                overtime_hours: calc.overtime_hours,
                double_overtime_hours: calc.double_overtime_hours,
                hourly_rate: calc.hourly_rate,
                base_pay: calc.base_pay,
                overtime_pay: calc.overtime_pay,
                double_overtime_pay: calc.double_overtime_pay,
              }),
            );
          }
        }

        await syncRepo.save(syncRecordsToInsert);

        return {
          statusCode: 201,
          message: 'Time entries converted to payroll entries successfully',
          data: {
            payroll_run_id: dto.payroll_run_id,
            merchant_id: dto.merchant_id,
            processed_time_entry_ids: syncRecordsToInsert
              .map((r) => r.time_entry_id)
              .sort((a, b) => a - b),
            payroll_entries: updatedEntries.map((e) =>
              this.toPayrollEntryResponseDto(e),
            ),
            summary: {
              time_entries_processed: syncRecordsToInsert.length,
              payroll_entries_created: payrollEntriesCreated,
              payroll_entries_updated: payrollEntriesUpdated,
              total_regular_hours: totalRegularHours,
              total_overtime_hours: totalOvertimeHours,
              total_double_overtime_hours: totalDoubleOvertimeHours,
              total_base_pay: totalBasePay,
              total_overtime_pay: totalOvertimePay,
              total_double_overtime_pay: totalDoubleOvertimePay,
            },
          },
        };
      });
    } catch (err) {
      if (this.isUniqueConstraintViolation(err)) {
        throw new ConflictException(
          `One or more time entries have already been converted for payroll run ${dto.payroll_run_id}`,
        );
      }
      throw err;
    }
  }
}
