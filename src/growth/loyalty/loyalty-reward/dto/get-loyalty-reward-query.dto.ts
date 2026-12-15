import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';

export class GetLoyaltyRewardQueryDto {
  @ApiProperty({ example: 1, description: 'Page number', required: false })
  @IsNumber()
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  page?: number;

  @ApiProperty({
    maximum: 100,
    example: 10,
    description: 'Number of items per page',
    required: false,
  })
  @IsNumber()
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiProperty({
    example: 'Name of the reward',
    description: 'Filter by reward name',
    required: false,
  })
  @IsString()
  @IsOptional()
  name?: string;

  @ApiProperty({
    example: 'Type of the reward',
    description: 'Filter by reward type',
    required: false,
  })
  @IsString()
  @IsOptional()
  type?: string;

  @ApiPropertyOptional({
    enum: ['true', 'false', 'all'],
    example: 'true',
    description:
      "Filter by active status: 'true' (only active, default), 'false' (only inactive), or 'all' (both active and inactive)",
  })
  @IsOptional()
  @IsIn(['true', 'false', 'all'])
  is_active?: 'true' | 'false' | 'all';
}
