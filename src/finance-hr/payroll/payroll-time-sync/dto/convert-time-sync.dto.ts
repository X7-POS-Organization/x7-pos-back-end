import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsDefined,
  IsInt,
  Min,
} from 'class-validator';

export class ConvertTimeSyncDto {
  @ApiProperty({
    example: 1,
    description: 'Target payroll execution cycle ID',
  })
  @IsDefined()
  @IsInt()
  @Min(1)
  payroll_run_id: number;

  @ApiProperty({
    example: 1,
    description: 'Scope tenant boundary (merchant ID)',
  })
  @IsDefined()
  @IsInt()
  @Min(1)
  merchant_id: number;

  @ApiProperty({
    example: [101, 102, 103],
    description: 'Selected verified time entry IDs to convert into payroll',
    type: [Number],
  })
  @IsDefined()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  time_entry_ids: number[];
}
