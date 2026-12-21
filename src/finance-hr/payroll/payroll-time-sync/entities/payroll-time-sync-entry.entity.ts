import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Unique,
  Index,
} from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';
import { PayrollRun } from '../../payroll-runs/entities/payroll-run.entity';
import { PayrollEntry } from '../../payroll-entries/entities/payroll-entry.entity';
import { TimeEntry } from '../../../hr/collaborator-time-entries/entities/time-entry.entity';
import { Merchant } from 'src/platform-saas/merchants/entities/merchant.entity';
import { Collaborator } from '../../../hr/collaborators/entities/collaborator.entity';

/**
 * Audit and idempotency ledger linking each verified TimeEntry converted into a PayrollEntry
 * for a given PayrollRun. The unique constraint on (payroll_run_id, time_entry_id) guarantees
 * that the same time log cannot be converted twice within the same payroll cycle.
 */
@Entity('payroll_time_sync_entries')
@Unique('UQ_payroll_time_sync_run_time_entry', [
  'payroll_run_id',
  'time_entry_id',
])
@Index('IDX_payroll_time_sync_payroll_entry', ['payroll_entry_id'])
@Index('IDX_payroll_time_sync_run_collaborator', [
  'payroll_run_id',
  'collaborator_id',
])
export class PayrollTimeSyncEntry {
  @ApiProperty({ example: 1, description: 'Unique identifier' })
  @PrimaryGeneratedColumn()
  id: number;

  @ApiProperty({ example: 1, description: 'Payroll run ID' })
  @Column({ type: 'int', name: 'payroll_run_id' })
  payroll_run_id: number;

  @ManyToOne(() => PayrollRun, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'payroll_run_id',
    foreignKeyConstraintName: 'FK_payroll_time_sync_entries_payroll_run_id',
  })
  payrollRun?: PayrollRun;

  @ApiProperty({ example: 1, description: 'Target payroll entry ID' })
  @Column({ type: 'int', name: 'payroll_entry_id' })
  payroll_entry_id: number;

  @ManyToOne(() => PayrollEntry, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'payroll_entry_id',
    foreignKeyConstraintName: 'FK_payroll_time_sync_entries_payroll_entry_id',
  })
  payrollEntry?: PayrollEntry;

  @ApiProperty({ example: 10, description: 'Converted time entry ID' })
  @Column({ type: 'int', name: 'time_entry_id' })
  time_entry_id: number;

  @ManyToOne(() => TimeEntry, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'time_entry_id',
    foreignKeyConstraintName: 'FK_payroll_time_sync_entries_time_entry_id',
  })
  timeEntry?: TimeEntry;

  @ApiProperty({ example: 1, description: 'Merchant ID' })
  @Column({ type: 'int', name: 'merchant_id' })
  merchant_id: number;

  @ManyToOne(() => Merchant, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'merchant_id',
    foreignKeyConstraintName: 'FK_payroll_time_sync_entries_merchant_id',
  })
  merchant?: Merchant;

  @ApiProperty({ example: 1, description: 'Collaborator ID' })
  @Column({ type: 'int', name: 'collaborator_id' })
  collaborator_id: number;

  @ManyToOne(() => Collaborator, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'collaborator_id',
    foreignKeyConstraintName: 'FK_payroll_time_sync_entries_collaborator_id',
  })
  collaborator?: Collaborator;

  @ApiProperty({ example: 8.5, description: 'Net worked hours' })
  @Column({
    type: 'decimal',
    precision: 6,
    scale: 2,
    name: 'net_worked_hours',
    default: 0,
  })
  net_worked_hours: number;

  @ApiProperty({ example: 8.0, description: 'Regular hours counted' })
  @Column({
    type: 'decimal',
    precision: 6,
    scale: 2,
    name: 'regular_hours',
    default: 0,
  })
  regular_hours: number;

  @ApiProperty({ example: 0.5, description: 'Overtime hours counted' })
  @Column({
    type: 'decimal',
    precision: 6,
    scale: 2,
    name: 'overtime_hours',
    default: 0,
  })
  overtime_hours: number;

  @ApiProperty({ example: 0, description: 'Double overtime hours counted' })
  @Column({
    type: 'decimal',
    precision: 6,
    scale: 2,
    name: 'double_overtime_hours',
    default: 0,
  })
  double_overtime_hours: number;

  @ApiProperty({ example: 20.0, description: 'Applied hourly rate' })
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    name: 'hourly_rate',
    default: 0,
  })
  hourly_rate: number;

  @ApiProperty({ example: 160.0, description: 'Calculated base pay amount' })
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    name: 'base_pay',
    default: 0,
  })
  base_pay: number;

  @ApiProperty({ example: 15.0, description: 'Calculated overtime pay amount' })
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    name: 'overtime_pay',
    default: 0,
  })
  overtime_pay: number;

  @ApiProperty({
    example: 0,
    description: 'Calculated double overtime pay amount',
  })
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    name: 'double_overtime_pay',
    default: 0,
  })
  double_overtime_pay: number;

  @ApiProperty({ description: 'Conversion timestamp' })
  @CreateDateColumn({ type: 'timestamp', name: 'created_at' })
  created_at: Date;
}
