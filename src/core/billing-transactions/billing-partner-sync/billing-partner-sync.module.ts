import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';

import { Receipt } from '../receipts/entities/receipt.entity';
import { ReceiptAuditLog } from '../receipts/audit/entities/receipt-audit-log.entity';
import { ReceiptAdjustmentNote } from '../receipt-adjustments/entities/receipt-adjustment-note.entity';
import { Order } from 'src/restaurant-operations/pos/orders/entities/order.entity';
import { Customer } from 'src/core/business-partners/customers/entities/customer.entity';
import { Supplier } from 'src/core/business-partners/suppliers/entities/supplier.entity';
import { Merchant } from 'src/platform-saas/merchants/entities/merchant.entity';
import { Company } from 'src/platform-saas/companies/entities/company.entity';

import { BillingPartnerSyncController } from './billing-partner-sync.controller';
import { BillingPartnerSyncService } from './billing-partner-sync.service';
import { BillingPartnerAccountController } from './billing-partner-account.controller';
import { BillingPartnerAccountService } from './billing-partner-account.service';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      Receipt,
      Order,
      Customer,
      Supplier,
      Merchant,
      Company,
      ReceiptAdjustmentNote,
      ReceiptAuditLog,
    ]),
  ],
  controllers: [BillingPartnerSyncController, BillingPartnerAccountController],
  providers: [BillingPartnerSyncService, BillingPartnerAccountService],
  exports: [BillingPartnerSyncService, BillingPartnerAccountService],
})
export class BillingPartnerSyncModule {}
