import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';
import { PayrollRun } from '../../payroll-runs/entities/payroll-run.entity';
import { Merchant } from 'src/platform-saas/merchants/entities/merchant.entity';
import { Shift } from 'src/restaurant-operations/shift/shifts/entities/shift.entity';

export interface PayrollTipSyncEntryAuditItem {
  payroll_entry_id: number;
  collaborator_id: number;
  previous_tips_amount: number;
  new_tips_amount: number;
  previous_gross_total: number;
  new_gross_total: number;
  previous_net_total: number;
  new_net_total: number;
  allocations_amount: number;
  settlements_amount: number;
}

export interface PayrollTipSyncSkippedAuditItem {
  payroll_entry_id: number;
  collaborator_id: number;
  existing_tips_amount: number;
  aggregated_tips_amount: number;
  reason: string;
}

export interface PayrollTipSyncAuditDetails {
  updated_entries: PayrollTipSyncEntryAuditItem[];
  skipped_entries: PayrollTipSyncSkippedAuditItem[];
  unmatched_collaborator_ids: number[];
}

/**
 * Immutable audit trail for `POST /api/v1/payroll/tips/sync` executions.
 * Records execution timestamp, acting user ID, filter parameters, and before/after
 * tip synchronization totals for accounting traceability.
 */
@Entity('payroll_tip_sync_logs')
@Index('IDX_payroll_tip_sync_logs_run_executed', [
  'payroll_run_id',
  'executed_at',
  'id',
])
@Index('IDX_payroll_tip_sync_logs_merchant_executed', [
  'merchant_id',
  'executed_at',
])
export class PayrollTipSyncLog {
  @ApiProperty({ example: 1, description: 'Unique audit log identifier' })
  @PrimaryGeneratedColumn()
  id: number;

  @ApiProperty({ example: 1, description: 'Target payroll run ID' })
  @Column({ type: 'int', name: 'payroll_run_id' })
  payroll_run_id: number;

  @ManyToOne(() => PayrollRun, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'payroll_run_id',
    foreignKeyConstraintName: 'FK_payroll_tip_sync_logs_payroll_run_id',
  })
  payrollRun?: PayrollRun;

  @ApiProperty({ example: 1, description: 'Merchant ID' })
  @Column({ type: 'int', name: 'merchant_id' })
  merchant_id: number;

  @ManyToOne(() => Merchant, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'merchant_id',
    foreignKeyConstraintName: 'FK_payroll_tip_sync_logs_merchant_id',
  })
  merchant?: Merchant;

  @ApiProperty({
    example: 12,
    nullable: true,
    description: 'Optional shift filter applied during synchronization',
  })
  @Column({ type: 'int', name: 'shift_id', nullable: true })
  shift_id: number | null;

  @ManyToOne(() => Shift, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'shift_id',
    foreignKeyConstraintName: 'FK_payroll_tip_sync_logs_shift_id',
  })
  shift?: Shift | null;

  @ApiProperty({
    example: 7,
    description: 'Authenticated user ID who executed the tips sync',
  })
  @Column({ type: 'int', name: 'executed_by_user_id' })
  executed_by_user_id: number;

  @ApiProperty({
    example: false,
    description: 'Whether existing manual tips were overwritten',
  })
  @Column({ type: 'boolean', name: 'override_existing', default: false })
  override_existing: boolean;

  @ApiProperty({
    example: 10,
    description: 'Number of active TipAllocation rows aggregated',
  })
  @Column({ type: 'int', name: 'allocations_count', default: 0 })
  allocations_count: number;

  @ApiProperty({
    example: 3,
    description: 'Number of active TipSettlement rows aggregated',
  })
  @Column({ type: 'int', name: 'settlements_count', default: 0 })
  settlements_count: number;

  @ApiProperty({
    example: 4,
    description: 'Number of PayrollEntry records updated',
  })
  @Column({ type: 'int', name: 'entries_updated_count', default: 0 })
  entries_updated_count: number;

  @ApiProperty({
    example: 1,
    description:
      'Number of PayrollEntry records skipped (existing tips preserved)',
  })
  @Column({ type: 'int', name: 'entries_skipped_count', default: 0 })
  entries_skipped_count: number;

  @ApiProperty({
    example: 425.5,
    description:
      'Total tips amount synchronized into updated PayrollEntry records',
  })
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    name: 'total_tips_synced',
    default: 0,
  })
  total_tips_synced: number;

  @ApiProperty({
    description: 'Detailed per-entry before/after snapshot and skipped items',
    nullable: true,
  })
  @Column({ type: 'jsonb', name: 'details', nullable: true })
  details: PayrollTipSyncAuditDetails | null;

  @ApiProperty({ description: 'Transaction execution timestamp' })
  @CreateDateColumn({ type: 'timestamp', name: 'executed_at' })
  executed_at: Date;
}
