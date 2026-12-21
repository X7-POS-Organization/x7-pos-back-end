import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDefined, IsInt, IsOptional, Min } from 'class-validator';

export class SyncPayrollTipsDto {
  @ApiProperty({
    example: 1,
    description: 'Target payroll run ID to bind synchronized tips',
  })
  @IsDefined()
  @IsInt()
  @Min(1)
  payroll_run_id: number;

  @ApiPropertyOptional({
    example: 12,
    description: 'Optional shift ID filter for POS tip pools',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  shift_id?: number;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'Whether to overwrite existing non-zero manual tips_amount values on matching PayrollEntry records',
  })
  @IsOptional()
  @IsBoolean()
  override_existing?: boolean = false;
}
