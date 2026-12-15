import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { MerchantPayrollRule } from 'src/core/configuration/merchant-payroll-rule/entity/merchant-payroll-rule.entity';
import { Company } from 'src/platform-saas/companies/entities/company.entity';
import { Merchant } from 'src/platform-saas/merchants/entities/merchant.entity';
import { PayrollEntry } from '../payroll-entries/entities/payroll-entry.entity';
import { PayrollRun } from '../payroll-runs/entities/payroll-run.entity';
import { PayrollDisbursement } from './entities/payroll-disbursement.entity';
import { PayrollDisbursementsController } from './payroll-disbursements.controller';
import { PayrollDisbursementsService } from './payroll-disbursements.service';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      PayrollDisbursement,
      PayrollRun,
      PayrollEntry,
      Company,
      Merchant,
      MerchantPayrollRule,
    ]),
  ],
  controllers: [PayrollDisbursementsController],
  providers: [PayrollDisbursementsService],
  exports: [PayrollDisbursementsService],
})
export class PayrollDisbursementsModule {}
