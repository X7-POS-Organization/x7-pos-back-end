import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { PayrollRun } from '../payroll-runs/entities/payroll-run.entity';
import { PayrollEntry } from '../payroll-entries/entities/payroll-entry.entity';
import { TimeEntry } from '../../hr/collaborator-time-entries/entities/time-entry.entity';
import { CollaboratorContract } from '../../hr/collaborator-contracts/entities/collaborator-contract.entity';
import { MerchantOvertimeRule } from 'src/core/configuration/merchant-overtime-rule/entity/merchant-overtime-rule.entity';
import { MerchantPayrollRule } from 'src/core/configuration/merchant-payroll-rule/entity/merchant-payroll-rule.entity';
import { PayrollTimeSyncEntry } from './entities/payroll-time-sync-entry.entity';
import { PayrollTimeSyncService } from './payroll-time-sync.service';
import { PayrollTimeSyncController } from './payroll-time-sync.controller';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      PayrollTimeSyncEntry,
      PayrollRun,
      PayrollEntry,
      TimeEntry,
      CollaboratorContract,
      MerchantOvertimeRule,
      MerchantPayrollRule,
    ]),
  ],
  controllers: [PayrollTimeSyncController],
  providers: [PayrollTimeSyncService],
  exports: [PayrollTimeSyncService],
})
export class PayrollTimeSyncModule {}
