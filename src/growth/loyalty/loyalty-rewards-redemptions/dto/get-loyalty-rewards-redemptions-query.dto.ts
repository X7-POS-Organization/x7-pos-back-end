import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';

export class GetLoyaltyRewardsRedemptionsQueryDto {
  @ApiPropertyOptional({
    description: 'Page number for pagination',
    type: Number,
    default: 1,
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Type(() => Number)
  page?: number = 1;

  @ApiPropertyOptional({
    description: 'Number of items per page for pagination',
    type: Number,
    default: 10,
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  limit?: number = 10;

  @ApiPropertyOptional({
    description: 'Filter by minimum redeemed points (greater than or equal to)',
    type: Number,
  })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  min_redeemed_points?: number;

  @ApiPropertyOptional({
    description: 'Filter by maximum redeemed points (less than or equal to)',
    type: Number,
  })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  max_redeemed_points?: number;

  @ApiPropertyOptional({
    enum: ['true', 'false', 'all'],
    example: 'true',
    description:
      "Filter by active status: 'true' (only active, default), 'false' (only inactive), or 'all'",
  })
  @IsOptional()
  @IsIn(['true', 'false', 'all'])
  is_active?: 'true' | 'false' | 'all';
}
