import { ApiProperty } from '@nestjs/swagger';
import { SuccessResponse } from 'src/common/dtos/success-response.dto';
import { PayrollEntryResponseDto } from '../../payroll-entries/dto/payroll-entry-response.dto';

export class ConvertTimeSyncSummaryDto {
  @ApiProperty({ example: 5, description: 'Number of time entries converted' })
  time_entries_processed: number;

  @ApiProperty({
    example: 1,
    description: 'Number of new payroll entries created',
  })
  payroll_entries_created: number;

  @ApiProperty({
    example: 1,
    description: 'Number of existing payroll entries updated',
  })
  payroll_entries_updated: number;

  @ApiProperty({ example: 40.0, description: 'Total regular hours converted' })
  total_regular_hours: number;

  @ApiProperty({ example: 4.5, description: 'Total overtime hours converted' })
  total_overtime_hours: number;

  @ApiProperty({
    example: 1.0,
    description: 'Total double overtime hours converted',
  })
  total_double_overtime_hours: number;

  @ApiProperty({ example: 800.0, description: 'Total base pay added' })
  total_base_pay: number;

  @ApiProperty({ example: 135.0, description: 'Total overtime pay added' })
  total_overtime_pay: number;

  @ApiProperty({
    example: 40.0,
    description: 'Total double overtime pay added',
  })
  total_double_overtime_pay: number;
}

export class ConvertTimeSyncDataDto {
  @ApiProperty({ example: 1, description: 'Target payroll run ID' })
  payroll_run_id: number;

  @ApiProperty({ example: 1, description: 'Scoped merchant ID' })
  merchant_id: number;

  @ApiProperty({
    example: [101, 102, 103],
    description: 'Time entry IDs processed in this conversion',
    type: [Number],
  })
  processed_time_entry_ids: number[];

  @ApiProperty({
    type: [PayrollEntryResponseDto],
    description: 'Active payroll entries created or updated by this conversion',
  })
  payroll_entries: PayrollEntryResponseDto[];

  @ApiProperty({
    type: ConvertTimeSyncSummaryDto,
    description: 'Aggregate hours and pay totals for this conversion batch',
  })
  summary: ConvertTimeSyncSummaryDto;
}

export class ConvertTimeSyncResponseDto extends SuccessResponse {
  @ApiProperty({ type: ConvertTimeSyncDataDto })
  data: ConvertTimeSyncDataDto;
}
