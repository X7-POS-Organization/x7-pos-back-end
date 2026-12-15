import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { FeatureAccessGuard } from 'src/auth/guards/feature-access.guard';
import { RequireFeature } from 'src/auth/decorators/require-feature.decorator';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { Scopes } from 'src/auth/decorators/scopes.decorator';
import { CurrentUser } from 'src/auth/decorators/current-user.decorator';
import { AuthenticatedUser } from 'src/auth/interfaces/authenticated-user.interface';
import { SUBSCRIPTION_FEATURE_IDS } from 'src/common/subscription/subscription-feature-ids';
import { ErrorResponse } from 'src/common/dtos/error-response.dto';
import { merchantScopeOf } from 'src/common/utils/merchant-scope.util';
import { UserRole } from 'src/platform-saas/users/constants/role.enum';
import { Scope } from 'src/platform-saas/users/constants/scope.enum';
import { PayrollTipsSyncService } from './payroll-tips-sync.service';
import { SyncPayrollTipsDto } from './dto/sync-payroll-tips.dto';
import { SyncPayrollTipsResponseDto } from './dto/sync-payroll-tips-response.dto';

@ApiTags('Finance & HR - Payroll - Tips sync')
@ApiBearerAuth()
@ApiExtraModels(ErrorResponse, SyncPayrollTipsResponseDto)
@Controller('v1/payroll/tips')
@RequireFeature(SUBSCRIPTION_FEATURE_IDS.PAYROLL_ENTRIES)
@UseGuards(JwtAuthGuard, RolesGuard, FeatureAccessGuard)
export class PayrollTipsSyncController {
  constructor(
    private readonly payrollTipsSyncService: PayrollTipsSyncService,
  ) {}

  @Post('sync')
  @HttpCode(HttpStatus.CREATED)
  @Roles(UserRole.MERCHANT_ADMIN, UserRole.PORTAL_ADMIN)
  @Scopes(
    Scope.ADMIN_PORTAL,
    Scope.MERCHANT_WEB,
    Scope.MERCHANT_ANDROID,
    Scope.MERCHANT_IOS,
    Scope.MERCHANT_CLOVER,
  )
  @ApiOperation({
    summary:
      'Synchronize POS tip allocations and settlements into PayrollEntry.tips_amount',
    description:
      'Aggregates active TipAllocation and payroll TipSettlement records for the target payroll run period (optionally filtered by shift_id), bulk-updates matching collaborator PayrollEntry.tips_amount values inside a database transaction (respecting override_existing), recalculates gross/net totals, and persists an immutable audit log with execution timestamp and user ID.',
  })
  @ApiBody({ type: SyncPayrollTipsDto })
  @ApiCreatedResponse({
    description:
      'Tip allocations and settlements synchronized into matching PayrollEntry records with audit trail recorded',
    type: SyncPayrollTipsResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Invalid payload, locked/paid payroll run, or shift outside the payroll run merchant/period',
    type: ErrorResponse,
  })
  @ApiNotFoundResponse({
    description: 'Target payroll run or shift not found',
    type: ErrorResponse,
  })
  @ApiUnauthorizedResponse({
    description: 'Unauthorized',
    type: ErrorResponse,
  })
  @ApiForbiddenResponse({
    description: 'Forbidden - merchant scope mismatch or insufficient role',
    type: ErrorResponse,
  })
  async sync(
    @Body() dto: SyncPayrollTipsDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<SyncPayrollTipsResponseDto> {
    return this.payrollTipsSyncService.sync(
      dto,
      user.id,
      merchantScopeOf(user),
    );
  }
}
