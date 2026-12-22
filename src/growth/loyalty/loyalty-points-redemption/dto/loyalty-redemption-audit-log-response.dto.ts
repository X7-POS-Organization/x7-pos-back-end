import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { SuccessResponse } from 'src/common/dtos/success-response.dto';

export class LoyaltyRedemptionAuditLogResponseDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ example: 1 })
  merchant_id: number;

  @ApiProperty({ example: 1 })
  order_id: number;

  @ApiProperty({ example: 1 })
  loyalty_customer_id: number;

  @ApiProperty({ example: 1 })
  loyalty_points_lock_id: number;

  @ApiProperty({
    example: 123,
    description: 'Cashier userId that authorized the redemption',
  })
  cashier_user_id: number;

  @ApiProperty({ example: 500 })
  redeemed_points: number;

  @ApiProperty({ example: 5.0 })
  redeemed_amount: number;

  @ApiProperty()
  created_at: Date;
}

export class AllPaginatedLoyaltyRedemptionAuditLogsDto extends SuccessResponse {
  @ApiProperty({ type: [LoyaltyRedemptionAuditLogResponseDto] })
  @Type(() => LoyaltyRedemptionAuditLogResponseDto)
  data: LoyaltyRedemptionAuditLogResponseDto[];

  @ApiProperty({
    example: 100,
    description: 'Total number of loyalty redemption audit logs',
  })
  total: number;

  @ApiProperty({
    example: 1,
    description: 'Current page number',
  })
  page: number;

  @ApiProperty({
    example: 10,
    description: 'Number of items per page',
  })
  limit: number;

  @ApiProperty({
    example: 10,
    description: 'Total number of pages',
  })
  totalPages: number;

  @ApiProperty({
    example: true,
    description: 'Whether there is a next page',
  })
  hasNext: boolean;

  @ApiProperty({
    example: false,
    description: 'Whether there is a previous page',
  })
  hasPrev: boolean;
}
