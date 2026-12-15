import { Module } from '@nestjs/common';
import { PayrollAdjustmentsModule } from './payroll-adjustments/payroll-adjustments.module';
import { PayrollEntriesModule } from './payroll-entries/payroll-entries.module';
import { PayrollRunsModule } from './payroll-runs/payroll-runs.module';
import { PayrollTaxDetailsModule } from './payroll-tax-details/payroll-tax-details.module';
import { PayrollTimeSyncModule } from './payroll-time-sync/payroll-time-sync.module';

@Module({
  imports: [
    PayrollAdjustmentsModule,
    PayrollEntriesModule,
    PayrollRunsModule,
    PayrollTaxDetailsModule,
    PayrollTimeSyncModule,
  ],
  exports: [
    PayrollAdjustmentsModule,
    PayrollEntriesModule,
    PayrollRunsModule,
    PayrollTaxDetailsModule,
    PayrollTimeSyncModule,
  ],
})
export class PayrollModule {}
