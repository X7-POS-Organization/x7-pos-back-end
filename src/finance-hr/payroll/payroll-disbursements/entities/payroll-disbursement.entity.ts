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
import { Company } from 'src/platform-saas/companies/entities/company.entity';
import { Merchant } from 'src/platform-saas/merchants/entities/merchant.entity';
import { PayrollRun } from '../../payroll-runs/entities/payroll-run.entity';
import { BankRoutingFormat } from '../constants/bank-routing-format.enum';

/**
 * Immutable transaction tracking record for each ACH payroll disbursement file
 * generated via `POST /api/v1/payroll/disbursements/ach-file`.
 */
@Entity('payroll_disbursements')
@Index('IDX_payroll_disbursements_run_created', [
  'payroll_run_id',
  'created_at',
  'id',
])
@Index('IDX_payroll_disbursements_merchant_created', [
  'merchant_id',
  'created_at',
])
export class PayrollDisbursement {
  @ApiProperty({ example: 1, description: 'Unique disbursement record ID' })
  @PrimaryGeneratedColumn()
  id: number;

  @ApiProperty({ example: 10, description: 'Target payroll run ID' })
  @Column({ type: 'int', name: 'payroll_run_id' })
  payroll_run_id: number;

  @ManyToOne(() => PayrollRun, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'payroll_run_id',
    foreignKeyConstraintName: 'FK_payroll_disbursements_payroll_run_id',
  })
  payrollRun?: PayrollRun;

  @ApiProperty({ example: 1, description: 'Company ID' })
  @Column({ type: 'int', name: 'company_id' })
  company_id: number;

  @ManyToOne(() => Company, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'company_id',
    foreignKeyConstraintName: 'FK_payroll_disbursements_company_id',
  })
  company?: Company;

  @ApiProperty({ example: 1, description: 'Merchant ID' })
  @Column({ type: 'int', name: 'merchant_id' })
  merchant_id: number;

  @ManyToOne(() => Merchant, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'merchant_id',
    foreignKeyConstraintName: 'FK_payroll_disbursements_merchant_id',
  })
  merchant?: Merchant;

  @ApiProperty({
    example: 7,
    description: 'Authenticated user ID who generated the disbursement file',
  })
  @Column({ type: 'int', name: 'generated_by_user_id' })
  generated_by_user_id: number;

  @ApiProperty({
    example: BankRoutingFormat.NACHA,
    enum: BankRoutingFormat,
    description: 'ACH banking file format used',
  })
  @Column({ type: 'varchar', length: 20, name: 'bank_routing_format' })
  bank_routing_format: BankRoutingFormat;

  @ApiProperty({
    example: 'payroll-run-10-nacha-20260116.ach',
    description: 'Generated file name',
  })
  @Column({ type: 'varchar', length: 255, name: 'file_name' })
  file_name: string;

  @ApiProperty({
    example: 'text/plain; charset=utf-8',
    description: 'HTTP Content-Type of the generated file',
  })
  @Column({ type: 'varchar', length: 100, name: 'content_type' })
  content_type: string;

  @ApiProperty({
    example: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    description: 'SHA-256 checksum of the exported ACH file bytes',
  })
  @Column({ type: 'varchar', length: 64, name: 'file_checksum_sha256' })
  file_checksum_sha256: string;

  @ApiProperty({ example: 960, description: 'File size in bytes' })
  @Column({ type: 'int', name: 'file_size_bytes', default: 0 })
  file_size_bytes: number;

  @ApiProperty({ example: 'USD', description: 'ISO 4217 currency code' })
  @Column({ type: 'varchar', length: 10, name: 'currency', default: 'USD' })
  currency: string;

  @ApiProperty({
    example: 12,
    description: 'Number of payable PayrollEntry records included in the file',
  })
  @Column({ type: 'int', name: 'entry_count', default: 0 })
  entry_count: number;

  @ApiProperty({
    example: 18540.5,
    description: 'Total net disbursement amount across all included entries',
  })
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    name: 'total_amount',
    default: 0,
  })
  total_amount: number;

  @ApiProperty({
    example: 'dispatched',
    description: 'Disbursement tracking status',
  })
  @Column({
    type: 'varchar',
    length: 30,
    name: 'status',
    default: 'dispatched',
  })
  status: string;

  @ApiProperty({ description: 'Disbursement generation timestamp' })
  @CreateDateColumn({ type: 'timestamp', name: 'created_at' })
  created_at: Date;
}
