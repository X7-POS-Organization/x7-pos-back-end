import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, Min } from 'class-validator';

/**
 * Cuerpo de PATCH /api/v1/billing/receipts/:id/assign-partner (Historia 11 de Billing API):
 * enlaza el recibo con un cliente y su compañía del directorio CORE de Business Partners.
 */
export class AssignReceiptPartnerDto {
  @ApiProperty({
    example: 12,
    description:
      'Customer (CORE Business Partners) the receipt is assigned to. It must exist and belong to the company.',
  })
  @IsInt()
  @Min(1)
  @IsNotEmpty()
  customer_id: number;

  @ApiProperty({
    example: 1,
    description:
      'Company profile of the customer. It must exist and be the company of the merchant that issued the receipt.',
  })
  @IsInt()
  @Min(1)
  @IsNotEmpty()
  company_id: number;
}
