import { ApiProperty } from '@nestjs/swagger';
import { SuccessResponse } from 'src/common/dtos/success-response.dto';
import { PayrollEntryResponseDto } from '../../payroll-entries/dto/payroll-entry-response.dto';

export class SyncPayrollTipsSkippedEntryDto {
  @ApiProperty({ example: 5 })
  payroll_entry_id: number;

  @ApiProperty({ example: 12 })
  collaborator_id: number;

  @ApiProperty({ example: 45.0 })
  existing_tips_amount: number;

  @ApiProperty({ example: 80.5 })
  aggregated_tips_amount: number;

  @ApiProperty({ example: 'existing_tips_preserved' })
  reason: string;
}

export class SyncPayrollTipsAuditDto {
  @ApiProperty({ example: 1, description: 'Audit log record ID' })
  audit_log_id: number;

  @ApiProperty({ example: 7, description: 'User ID who executed the sync' })
  executed_by_user_id: number;

  @ApiProperty({
    example: '2026-01-16T12:30:00.000Z',
    description: 'Transaction execution timestamp (ISO-8601)',
  })
  executed_at: string;
}

export class SyncPayrollTipsSummaryDto {
  @ApiProperty({
    example: 10,
    description: 'Number of active TipAllocation rows aggregated',
  })
  allocations_processed: number;

  @ApiProperty({
    example: 3,
    description: 'Number of active TipSettlement rows aggregated',
  })
  settlements_processed: number;

  @ApiProperty({
    example: 4,
    description: 'Number of matching PayrollEntry records updated',
  })
  entries_updated: number;

  @ApiProperty({
    example: 1,
    description:
      'Number of matching PayrollEntry records skipped because override_existing was false',
  })
  entries_skipped: number;

  @ApiProperty({
    example: [99],
    type: [Number],
    description:
      'Collaborator IDs with aggregated tips who have no active PayrollEntry in this payroll run',
  })
  unmatched_collaborator_ids: number[];

  @ApiProperty({
    example: 425.5,
    description:
      'Total tips amount written across updated PayrollEntry records',
  })
  total_tips_synced: number;
}

export class SyncPayrollTipsDataDto {
  @ApiProperty({ example: 1 })
  payroll_run_id: number;

  @ApiProperty({ example: 1 })
  merchant_id: number;

  @ApiProperty({ example: 12, nullable: true })
  shift_id: number | null;

  @ApiProperty({ example: false })
  override_existing: boolean;

  @ApiProperty({ type: [PayrollEntryResponseDto] })
  updated_entries: PayrollEntryResponseDto[];

  @ApiProperty({ type: [SyncPayrollTipsSkippedEntryDto] })
  skipped_entries: SyncPayrollTipsSkippedEntryDto[];

  @ApiProperty({ type: SyncPayrollTipsSummaryDto })
  summary: SyncPayrollTipsSummaryDto;

  @ApiProperty({ type: SyncPayrollTipsAuditDto })
  audit: SyncPayrollTipsAuditDto;
}

export class SyncPayrollTipsResponseDto extends SuccessResponse {
  @ApiProperty({ type: SyncPayrollTipsDataDto })
  data: SyncPayrollTipsDataDto;
}
