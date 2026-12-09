import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Mayor valor de una columna int de Postgres (puntos). */
export const MAX_POINTS_TO_REDEEM = 2_147_483_647;

/**
 * Cuerpo de POST /api/v1/billing/receipts/:id/apply-loyalty (Historia 12 de Billing API):
 * { loyalty_customer_id, coupon_code, points_to_redeem }. Se aplica el cupón, los puntos o
 * ambos; al menos uno de los dos es obligatorio (lo valida el servicio).
 */
export class ApplyLoyaltyDto {
  @ApiProperty({
    example: 5,
    description:
      'Loyalty customer (loyalty_customers.id) of a program of your merchant. It must be the customer of the receipt.',
  })
  @IsInt()
  @Min(1)
  @IsNotEmpty()
  loyalty_customer_id: number;

  @ApiPropertyOptional({
    example: 'WELCOME10',
    description:
      'Promotional coupon of the loyalty customer: ACTIVE and not expired. Its discount_value is deducted from the receipt (at most down to 0) and the coupon is marked REDEEMED.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  coupon_code?: string;

  @ApiPropertyOptional({
    example: 500,
    minimum: 0,
    description:
      'Loyalty points to redeem (converted with the program redeem_points_per_currency). They cannot exceed the available balance (current points − active reservations) nor the receipt balance.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_POINTS_TO_REDEEM)
  points_to_redeem?: number;
}
