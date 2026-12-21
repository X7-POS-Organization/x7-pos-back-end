import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { MerchantPayrollRule } from 'src/core/configuration/merchant-payroll-rule/entity/merchant-payroll-rule.entity';
import { Shift } from 'src/restaurant-operations/shift/shifts/entities/shift.entity';
import { TipAllocation } from 'src/restaurant-operations/tips/tip-allocations/entities/tip-allocation.entity';
import { TipSettlement } from 'src/restaurant-operations/tips/tip-settlements/entities/tip-settlement.entity';
import { PayrollEntry } from '../payroll-entries/entities/payroll-entry.entity';
import { PayrollRun } from '../payroll-runs/entities/payroll-run.entity';
import { PayrollTipSyncLog } from './entities/payroll-tip-sync-log.entity';
import { PayrollTipsSyncService } from './payroll-tips-sync.service';
import { PayrollTipsSyncController } from './payroll-tips-sync.controller';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      PayrollTipSyncLog,
      PayrollRun,
      PayrollEntry,
      Shift,
      TipAllocation,
      TipSettlement,
      MerchantPayrollRule,
    ]),
  ],
  controllers: [PayrollTipsSyncController],
  providers: [PayrollTipsSyncService],
  exports: [PayrollTipsSyncService],
})
export class PayrollTipsSyncModule {}
