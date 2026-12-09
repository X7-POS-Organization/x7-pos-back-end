import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Request as ExpressRequest } from 'express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { FeatureAccessGuard } from 'src/auth/guards/feature-access.guard';
import { RequireFeature } from 'src/auth/decorators/require-feature.decorator';
import { SUBSCRIPTION_FEATURE_IDS } from 'src/common/subscription/subscription-feature-ids';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { Scopes } from 'src/auth/decorators/scopes.decorator';
import { UserRole } from 'src/platform-saas/users/constants/role.enum';
import { Scope } from 'src/platform-saas/users/constants/scope.enum';
import { ErrorResponse } from 'src/common/dtos/error-response.dto';
import { AuthenticatedUser } from 'src/auth/interfaces/authenticated-user.interface';

import { FiscalLock } from '../receipts/fiscal-lock/fiscal-lock.decorator';
import { FiscalLockSource } from '../receipts/fiscal-lock/fiscal-lock.constants';
import { FISCAL_LOCK_MESSAGE } from '../receipts/utils/fiscal-lock.util';
import { receiptActorOf } from '../receipts/audit/receipt-audit.util';
import { BillingPartnerAccountService } from './billing-partner-account.service';
import { AssignReceiptPartnerDto } from './dto/assign-receipt-partner.dto';
import { PartnerStatementQueryDto } from './dto/partner-statement-query.dto';
import {
  AssignReceiptPartnerResponseDto,
  PartnerStatementResponseDto,
} from './dto/partner-account-response.dto';

type AuthenticatedRequest = ExpressRequest & { user?: AuthenticatedUser };

/**
 * Historia 11 de Billing API — asignación de socio y estado de cuenta:
 * - PATCH /api/v1/billing/receipts/:id/assign-partner
 * - GET   /api/v1/billing/partners/:customer_id/statement
 */
@ApiTags('Core - Billing transactions - Partner accounts')
@ApiBearerAuth()
@ApiExtraModels(ErrorResponse)
@UseGuards(JwtAuthGuard, RolesGuard, FeatureAccessGuard)
@Controller('v1/billing')
@RequireFeature(SUBSCRIPTION_FEATURE_IDS.RECEIPTS)
export class BillingPartnerAccountController {
  constructor(private readonly accountService: BillingPartnerAccountService) {}

  /** Merchant del usuario autenticado (Passport lo cuelga de `req.user`). */
  private merchantIdOf(req: AuthenticatedRequest): number {
    const merchantId = req.user?.merchant?.id;
    if (!merchantId) {
      throw new ForbiddenException(
        'User must be associated with a merchant for this operation',
      );
    }
    return merchantId;
  }

  @Patch('receipts/:id/assign-partner')
  @FiscalLock(FiscalLockSource.RECEIPT_PARAM)
  @Roles(UserRole.MERCHANT_ADMIN, UserRole.MERCHANT_USER)
  @Scopes(
    Scope.MERCHANT_WEB,
    Scope.MERCHANT_ANDROID,
    Scope.MERCHANT_IOS,
    Scope.MERCHANT_CLOVER,
  )
  @ApiOperation({
    summary: 'Assign a receipt to a customer and company profile (Historia 11)',
    description: `Links the receipt to the CORE Business Partners directory: customer_id and company_id must exist (404) and belong to the company of the merchant that issued the receipt (403). The receipt must be of your merchant; fiscally locked or inactive receipts are immutable (403 "${FISCAL_LOCK_MESSAGE}"). A receipt points to a single partner, so any supplier link is cleared. A PARTNER_ASSIGNED event is added to the receipt activity log.`,
  })
  @ApiParam({ name: 'id', type: Number, description: 'Receipt ID' })
  @ApiBody({ type: AssignReceiptPartnerDto })
  @ApiOkResponse({
    description: 'Receipt linked to the customer and company',
    type: AssignReceiptPartnerResponseDto,
  })
  @ApiBadRequestResponse({ description: 'Invalid data', type: ErrorResponse })
  @ApiUnauthorizedResponse({ description: 'Unauthorized', type: ErrorResponse })
  @ApiForbiddenResponse({
    description:
      'Receipt, customer or company outside your merchant / company, or receipt fiscally locked',
    type: ErrorResponse,
  })
  @ApiNotFoundResponse({
    description: 'Receipt, customer or company not found',
    type: ErrorResponse,
  })
  async assignPartner(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AssignReceiptPartnerDto,
    @Request() req: AuthenticatedRequest,
  ): Promise<AssignReceiptPartnerResponseDto> {
    return this.accountService.assignPartner(
      id,
      dto,
      this.merchantIdOf(req),
      receiptActorOf(req.user),
    );
  }

  @Get('partners/:customer_id/statement')
  @Roles(UserRole.MERCHANT_ADMIN, UserRole.MERCHANT_USER)
  @Scopes(
    Scope.MERCHANT_WEB,
    Scope.MERCHANT_ANDROID,
    Scope.MERCHANT_IOS,
    Scope.MERCHANT_CLOVER,
  )
  @ApiOperation({
    summary: 'Billing statement of a customer (Historia 11)',
    description:
      'Every active receipt / invoice of the customer (explicitly assigned or, without an explicit link, the order customer) with its amounts, its credit / debit notes and the payment amount and balance of its order, plus totals (invoiced, credits, debits, net, paid, outstanding). Scope: your merchant (default) or scope=company (optionally merchantId); optional dateFrom / dateTo over the receipt created_at.',
  })
  @ApiParam({ name: 'customer_id', type: Number, description: 'Customer ID' })
  @ApiOkResponse({
    description: 'Statement retrieved',
    type: PartnerStatementResponseDto,
  })
  @ApiBadRequestResponse({ description: 'Invalid query', type: ErrorResponse })
  @ApiUnauthorizedResponse({ description: 'Unauthorized', type: ErrorResponse })
  @ApiForbiddenResponse({
    description: 'Customer or merchant outside your company',
    type: ErrorResponse,
  })
  @ApiNotFoundResponse({
    description: 'Customer not found',
    type: ErrorResponse,
  })
  async getStatement(
    @Param('customer_id', ParseIntPipe) customerId: number,
    @Query() query: PartnerStatementQueryDto,
    @Request() req: AuthenticatedRequest,
  ): Promise<PartnerStatementResponseDto> {
    return this.accountService.getStatement(
      customerId,
      this.merchantIdOf(req),
      query,
    );
  }
}
