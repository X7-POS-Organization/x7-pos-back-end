import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { MerchantPayrollRule } from 'src/core/configuration/merchant-payroll-rule/entity/merchant-payroll-rule.entity';
import { Company } from 'src/platform-saas/companies/entities/company.entity';
import { Merchant } from 'src/platform-saas/merchants/entities/merchant.entity';
import { PayrollEntry } from '../payroll-entries/entities/payroll-entry.entity';
import { PayrollRunStatus } from '../payroll-runs/constants/payroll-run-status.enum';
import { PayrollRun } from '../payroll-runs/entities/payroll-run.entity';
import { BankRoutingFormat } from './constants/bank-routing-format.enum';
import { GenerateAchFileDto } from './dto/generate-ach-file.dto';
import { PayrollDisbursement } from './entities/payroll-disbursement.entity';
import {
  AchDisbursementEntryInput,
  generateAchBankingFile,
} from './payroll-ach-file.formatter';

export interface AchDisbursementExportResult {
  disbursementId: number;
  payrollRunId: number;
  merchantId: number;
  format: BankRoutingFormat;
  fileName: string;
  contentType: string;
  buffer: Buffer;
  checksumSha256: string;
  totalAmount: number;
  entryCount: number;
  currency: string;
  payrollRunStatus: PayrollRunStatus;
}

@Injectable()
export class PayrollDisbursementsService {
  constructor(private readonly dataSource: DataSource) {}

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

  async generateAchFile(
    dto: GenerateAchFileDto,
    actorUserId: number,
    scopedMerchantId?: number,
  ): Promise<AchDisbursementExportResult> {
    return this.dataSource.transaction(async (manager) => {
      const payrollRunRepo = manager.getRepository(PayrollRun);
      const payrollEntryRepo = manager.getRepository(PayrollEntry);
      const companyRepo = manager.getRepository(Company);
      const merchantRepo = manager.getRepository(Merchant);
      const disbursementRepo = manager.getRepository(PayrollDisbursement);

      // 1. Lock target PayrollRun to prevent concurrent double-disbursement
      const payrollRun = await payrollRunRepo.findOne({
        where: { id: dto.payroll_run_id, deleted_at: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!payrollRun) {
        throw new NotFoundException(
          `Payroll run with ID ${dto.payroll_run_id} not found`,
        );
      }

      // 2. Enforce tenant boundary
      if (
        scopedMerchantId != null &&
        payrollRun.merchant_id !== scopedMerchantId
      ) {
        throw new ForbiddenException(
          'You can only access payroll data of your merchant',
        );
      }

      // 3. Approval State Guard: must be strictly APPROVED
      if (payrollRun.status !== PayrollRunStatus.APPROVED) {
        throw new ForbiddenException(
          `Payroll run ${payrollRun.id} must be in '${PayrollRunStatus.APPROVED}' status to generate an ACH disbursement file (current status: '${payrollRun.status}')`,
        );
      }

      // 4. Load active PayrollEntries for this run along with collaborator metadata
      const entries = await payrollEntryRepo.find({
        where: { payroll_run_id: payrollRun.id, deleted_at: IsNull() },
        relations: ['collaborator'],
        order: { collaborator_id: 'ASC', id: 'ASC' },
      });

      const payableEntries: AchDisbursementEntryInput[] = entries
        .filter((e) => Number(e.net_total) > 0)
        .map((e) => ({
          payroll_entry_id: e.id,
          collaborator_id: e.collaborator_id,
          employee_id: e.collaborator?.employeeId ?? null,
          collaborator_name:
            e.collaborator?.name?.trim() || `Collaborator ${e.collaborator_id}`,
          base_pay: Number(e.base_pay),
          overtime_pay: Number(e.overtime_pay),
          double_overtime_pay: Number(e.double_overtime_pay),
          tips_amount: Number(e.tips_amount),
          bonuses: Number(e.bonuses),
          deductions: Number(e.deductions),
          gross_total: Number(e.gross_total),
          tax_total: Number(e.tax_total),
          net_total: Number(e.net_total),
        }));

      if (payableEntries.length === 0) {
        throw new BadRequestException(
          `Payroll run ${payrollRun.id} has no payable payroll entries (net_total > 0) to disburse`,
        );
      }

      // 5. Load originator metadata and currency
      const [company, merchant, payrollRule] = await Promise.all([
        companyRepo.findOne({ where: { id: payrollRun.company_id } }),
        merchantRepo.findOne({ where: { id: payrollRun.merchant_id } }),
        this.loadActivePayrollRule(
          manager,
          payrollRun.merchant_id,
          payrollRun.company_id,
        ),
      ]);

      const currency = (
        payrollRule?.currency ||
        company?.base_currency ||
        'USD'
      )
        .trim()
        .toUpperCase();

      const generatedAt = new Date();

      // 6. Generate formatted ACH banking file
      const achFile = generateAchBankingFile({
        payrollRunId: payrollRun.id,
        companyId: payrollRun.company_id,
        companyName:
          company?.legal_name?.trim() ||
          company?.name?.trim() ||
          `Company ${payrollRun.company_id}`,
        companyTaxId: company?.tax_id ?? null,
        merchantId: payrollRun.merchant_id,
        merchantName:
          merchant?.name?.trim() || `Merchant ${payrollRun.merchant_id}`,
        periodStart: payrollRun.period_start,
        periodEnd: payrollRun.period_end,
        currency,
        format: dto.bank_routing_format,
        generatedAt,
        entries: payableEntries,
      });

      // 7. Record immutable disbursement tracking log
      const disbursement = disbursementRepo.create({
        payroll_run_id: payrollRun.id,
        company_id: payrollRun.company_id,
        merchant_id: payrollRun.merchant_id,
        generated_by_user_id: actorUserId,
        bank_routing_format: dto.bank_routing_format,
        file_name: achFile.fileName,
        content_type: achFile.contentType,
        file_checksum_sha256: achFile.checksumSha256,
        file_size_bytes: achFile.buffer.length,
        currency,
        entry_count: achFile.entryCount,
        total_amount: achFile.totalAmount,
        status: 'dispatched',
      });
      const savedDisbursement = await disbursementRepo.save(disbursement);

      // 8. Transition parent PayrollRun status from APPROVED -> PAID atomically
      payrollRun.status = PayrollRunStatus.PAID;
      await payrollRunRepo.save(payrollRun);

      return {
        disbursementId: savedDisbursement.id,
        payrollRunId: payrollRun.id,
        merchantId: payrollRun.merchant_id,
        format: achFile.format,
        fileName: achFile.fileName,
        contentType: achFile.contentType,
        buffer: achFile.buffer,
        checksumSha256: achFile.checksumSha256,
        totalAmount: achFile.totalAmount,
        entryCount: achFile.entryCount,
        currency,
        payrollRunStatus: payrollRun.status,
      };
    });
  }
}
