import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { Order } from 'src/restaurant-operations/pos/orders/entities/order.entity';
import { LoyaltyCustomer } from 'src/growth/loyalty/loyalty-customer/entities/loyalty-customer.entity';
import { LoyaltyProgram } from 'src/growth/loyalty/loyalty-programs/entities/loyalty-program.entity';
import { LoyaltyCoupon } from 'src/growth/loyalty/loyalty-coupons/entities/loyalty-coupon.entity';
import { LoyaltyPointTransaction } from 'src/growth/loyalty/loyalty-points-transaction/entities/loyalty-points-transaction.entity';
import { LoyaltyPointsLock } from 'src/growth/loyalty/loyalty-points-redemption/entities/loyalty-points-lock.entity';
import { Receipt } from '../receipts/entities/receipt.entity';
import { ReceiptItem } from '../receipt-item/entities/receipt-item.entity';
import { ReceiptTax } from '../receipt-tax/entities/receipt-tax.entity';
import { ReceiptAuditLog } from '../receipts/audit/entities/receipt-audit-log.entity';
import { ReceiptsModule } from '../receipts/receipts.module';
import { ReceiptLoyaltyController } from './receipt-loyalty.controller';
import { ReceiptLoyaltyService } from './receipt-loyalty.service';

/** Redención de cupones y puntos de lealtad sobre recibos (Historia 12 de Billing API). */
@Module({
  imports: [
    AuthModule,
    ReceiptsModule,
    TypeOrmModule.forFeature([
      Receipt,
      ReceiptItem,
      ReceiptTax,
      ReceiptAuditLog,
      Order,
      LoyaltyCustomer,
      LoyaltyProgram,
      LoyaltyCoupon,
      LoyaltyPointTransaction,
      LoyaltyPointsLock,
    ]),
  ],
  controllers: [ReceiptLoyaltyController],
  providers: [ReceiptLoyaltyService],
  exports: [ReceiptLoyaltyService],
})
export class ReceiptLoyaltyModule {}
