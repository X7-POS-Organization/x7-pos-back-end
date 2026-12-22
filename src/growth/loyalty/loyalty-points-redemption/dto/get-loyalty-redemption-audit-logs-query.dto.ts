import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsOptional, Max, Min } from 'class-validator';

export class GetLoyaltyRedemptionAuditLogsQueryDto {
  @ApiPropertyOptional({
    description: 'Page number for pagination',
    type: Number,
    default: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page?: number = 1;

  @ApiPropertyOptional({
    description: 'Number of items per page for pagination',
    type: Number,
    default: 10,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  limit?: number = 10;

  @ApiPropertyOptional({
    description: 'Filter audit logs by order ID',
    type: Number,
    example: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  order_id?: number;

  @ApiPropertyOptional({
    description: 'Filter audit logs by loyalty customer ID',
    type: Number,
    example: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  loyalty_customer_id?: number;

  @ApiPropertyOptional({
    description: 'Filter audit logs by cashier user ID',
    type: Number,
    example: 123,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  cashier_user_id?: number;

  @ApiPropertyOptional({
    description:
      'Filter audit logs created on or after this date (ISO 8601 date string)',
    example: '2026-01-01',
  })
  @IsOptional()
  @IsDateString()
  date_from?: string;

  @ApiPropertyOptional({
    description:
      'Filter audit logs created on or before this date (ISO 8601 date string)',
    example: '2026-01-31',
  })
  @IsOptional()
  @IsDateString()
  date_to?: string;
}
