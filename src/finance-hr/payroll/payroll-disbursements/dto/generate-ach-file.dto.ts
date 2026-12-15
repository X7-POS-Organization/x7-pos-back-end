import { ApiProperty } from '@nestjs/swagger';
import { IsDefined, IsEnum, IsInt, Min } from 'class-validator';
import { BankRoutingFormat } from '../constants/bank-routing-format.enum';

export class GenerateAchFileDto {
  @ApiProperty({
    example: 10,
    description: 'Target payroll run ID (must be in APPROVED status)',
  })
  @IsDefined()
  @IsInt()
  @Min(1)
  payroll_run_id: number;

  @ApiProperty({
    example: BankRoutingFormat.NACHA,
    enum: BankRoutingFormat,
    description: 'ACH banking file output format (NACHA, CSV, or ISO20022)',
  })
  @IsDefined()
  @IsEnum(BankRoutingFormat)
  bank_routing_format: BankRoutingFormat;
}
