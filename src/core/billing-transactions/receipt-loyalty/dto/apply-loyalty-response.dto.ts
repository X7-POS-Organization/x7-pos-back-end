import { ApiProperty } from '@nestjs/swagger';
import { SuccessResponse } from 'src/common/dtos/success-response.dto';

export class AppliedCouponDto {
  @ApiProperty({ example: 3 })
  id: number;

  @ApiProperty({ example: 'WELCOME10' })
  code: string;

  @ApiProperty({ example: 10, description: 'Coupon discount_value' })
  discount_value: number;

  @ApiProperty({
    example: 10,
    description:
      'Amount deducted from the receipt (the coupon value, at most the receipt balance)',
  })
  discount_applied: number;
}

export class RedeemedPointsDto {
  @ApiProperty({ example: 500 })
  points_redeemed: number;

  @ApiProperty({ example: 5, description: 'Amount deducted for the points' })
  discount_applied: number;

  @ApiProperty({ example: 1200, description: 'current_points before' })
  balance_before: number;

  @ApiProperty({ example: 700, description: 'current_points after' })
  balance_after: number;

  @ApiProperty({
    example: 700,
    description: 'Points still redeemable (balance − active reservations)',
  })
  available_after: number;

  @ApiProperty({
    example: 41,
    nullable: true,
    description: 'Ledger entry (loyalty_point_transactions.id, REDEMPTION)',
  })
  ledger_transaction_id: number | null;
}

export class AppliedLoyaltyDto {
  @ApiProperty({ example: 120 })
  receipt_id: number;

  @ApiProperty({ example: 'INV-000120', nullable: true })
  invoice_number: string | null;

  @ApiProperty({ example: 5 })
  loyalty_customer_id: number;

  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty({ example: 100 })
  subtotal: number;

  @ApiProperty({ example: 19 })
  total_tax: number;

  @ApiProperty({
    example: 15,
    description: 'Total discount after applying the loyalty rewards',
  })
  total_discount: number;

  @ApiProperty({
    example: 15,
    description: 'Accumulated loyalty discount of the receipt',
  })
  loyalty_discount: number;

  @ApiProperty({ example: 104, description: 'Grand total after the discount' })
  grand_total: number;

  @ApiProperty({ example: 0 })
  previous_total_discount: number;

  @ApiProperty({ example: 119 })
  previous_grand_total: number;

  @ApiProperty({
    example: 15,
    description: 'Discount applied by this request (coupon + points)',
  })
  discount_applied: number;

  @ApiProperty({ type: () => AppliedCouponDto, nullable: true })
  coupon: AppliedCouponDto | null;

  @ApiProperty({ type: () => RedeemedPointsDto, nullable: true })
  points: RedeemedPointsDto | null;
}

export class ApplyLoyaltyResponseDto extends SuccessResponse {
  @ApiProperty({ type: () => AppliedLoyaltyDto })
  data: AppliedLoyaltyDto;
}
