import { IntersectionType } from '@nestjs/swagger';

import { ReceiptDateRangeQueryDto } from '../../receipts/dto/receipt-date-range-query.dto';
import { PartnerSyncScopeQueryDto } from './partner-sync-query.dto';

/**
 * Filtros del estado de cuenta (GET /api/v1/billing/partners/:customer_id/statement):
 * - scope / merchantId: mismo alcance que el resto de Partner sync (merchant de la sesión o
 *   toda su compañía, opcionalmente una sucursal).
 * - dateFrom / dateTo: rango (YYYY-MM-DD, inclusive) sobre created_at de los recibos.
 */
export class PartnerStatementQueryDto extends IntersectionType(
  PartnerSyncScopeQueryDto,
  ReceiptDateRangeQueryDto,
) {}
