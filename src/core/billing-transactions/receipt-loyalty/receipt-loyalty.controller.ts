import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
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
import { Request as ExpressRequest } from 'express';
import { FeatureAccessGuard } from 'src/auth/guards/feature-access.guard';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { RequireFeature } from 'src/auth/decorators/require-feature.decorator';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { Scopes } from 'src/auth/decorators/scopes.decorator';
import { AuthenticatedUser } from 'src/auth/interfaces/authenticated-user.interface';
import { SUBSCRIPTION_FEATURE_IDS } from 'src/common/subscription/subscription-feature-ids';
import { ErrorResponse } from 'src/common/dtos/error-response.dto';
import { UserRole } from 'src/platform-saas/users/constants/role.enum';
import { Scope } from 'src/platform-saas/users/constants/scope.enum';
import { FiscalLock } from '../receipts/fiscal-lock/fiscal-lock.decorator';
import { FiscalLockSource } from '../receipts/fiscal-lock/fiscal-lock.constants';
import { FISCAL_LOCK_MESSAGE } from '../receipts/utils/fiscal-lock.util';
import { receiptActorOf } from '../receipts/audit/receipt-audit.util';
import { ReceiptLoyaltyService } from './receipt-loyalty.service';
import { ApplyLoyaltyDto } from './dto/apply-loyalty.dto';
import { ApplyLoyaltyResponseDto } from './dto/apply-loyalty-response.dto';
import {
  INSUFFICIENT_POINTS_MESSAGE,
  NOTHING_TO_APPLY_MESSAGE,
} from './receipt-loyalty.util';

type AuthenticatedRequest = ExpressRequest & { user?: AuthenticatedUser };

/**
 * Historia 12 de Billing API — POST /api/v1/billing/receipts/:id/apply-loyalty: los cajeros
 * aplican cupones promocionales y canjean puntos de lealtad sobre un recibo.
 */
@ApiTags('Core - Billing transactions - Loyalty redemption')
@ApiBearerAuth()
@ApiExtraModels(ErrorResponse)
@UseGuards(JwtAuthGuard, RolesGuard, FeatureAccessGuard)
@Controller('v1/billing/receipts')
@RequireFeature(SUBSCRIPTION_FEATURE_IDS.RECEIPTS)
export class ReceiptLoyaltyController {
  constructor(private readonly loyaltyService: ReceiptLoyaltyService) {}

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

  @Post(':id/apply-loyalty')
  @HttpCode(HttpStatus.OK)
  @FiscalLock(FiscalLockSource.RECEIPT_PARAM)
  @Roles(UserRole.MERCHANT_ADMIN, UserRole.MERCHANT_USER)
  @Scopes(
    Scope.MERCHANT_WEB,
    Scope.MERCHANT_ANDROID,
    Scope.MERCHANT_IOS,
    Scope.MERCHANT_CLOVER,
  )
  @ApiOperation({
    summary:
      'Apply a loyalty coupon and / or redeem points on a receipt (Historia 12)',
    description: `Validates the loyalty customer (program of your merchant and customer of the receipt), the coupon (owned by the loyalty customer, ACTIVE and not expired) and the point balance (program minimum and current points − active reservations; otherwise 400 "${INSUFFICIENT_POINTS_MESSAGE}"). Then, in one transaction, recalculates the receipt, deducts the coupon value (at most down to 0) and the value of the points (points ÷ redeem_points_per_currency; they cannot exceed the receipt balance), updates loyalty_discount, total_discount and grand_total, deducts the points from the customer ledger (REDEMPTION transaction), marks the coupon REDEEMED and records LOYALTY_APPLIED in the receipt activity log. At least one of coupon_code / points_to_redeem is required (400 "${NOTHING_TO_APPLY_MESSAGE}"). Fiscally locked or inactive receipts are immutable (403 "${FISCAL_LOCK_MESSAGE}").`,
  })
  @ApiParam({ name: 'id', type: Number, description: 'Receipt ID' })
  @ApiBody({ type: ApplyLoyaltyDto })
  @ApiOkResponse({
    description: 'Loyalty rewards applied',
    type: ApplyLoyaltyResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Invalid data, invalid / expired / redeemed coupon, insufficient points, points above the receipt balance or loyalty customer that is not the receipt customer',
    type: ErrorResponse,
  })
  @ApiUnauthorizedResponse({ description: 'Unauthorized', type: ErrorResponse })
  @ApiForbiddenResponse({
    description: 'Receipt of another merchant or fiscally locked',
    type: ErrorResponse,
  })
  @ApiNotFoundResponse({
    description: 'Receipt, loyalty customer or coupon not found',
    type: ErrorResponse,
  })
  async applyLoyalty(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ApplyLoyaltyDto,
    @Request() req: AuthenticatedRequest,
  ): Promise<ApplyLoyaltyResponseDto> {
    return this.loyaltyService.applyLoyalty(
      id,
      dto,
      this.merchantIdOf(req),
      receiptActorOf(req.user),
    );
  }
}
