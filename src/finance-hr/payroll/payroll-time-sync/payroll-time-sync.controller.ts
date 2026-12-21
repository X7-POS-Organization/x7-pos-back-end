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
  ApiConflictResponse,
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
import { PayrollTimeSyncService } from './payroll-time-sync.service';
import { ConvertTimeSyncDto } from './dto/convert-time-sync.dto';
import { ConvertTimeSyncResponseDto } from './dto/convert-time-sync-response.dto';

@ApiTags('Finance & HR - Payroll - Time sync')
@ApiBearerAuth()
@ApiExtraModels(ErrorResponse, ConvertTimeSyncResponseDto)
@Controller('v1/payroll/time-sync')
@RequireFeature(SUBSCRIPTION_FEATURE_IDS.PAYROLL_ENTRIES)
@UseGuards(JwtAuthGuard, RolesGuard, FeatureAccessGuard)
export class PayrollTimeSyncController {
  constructor(
    private readonly payrollTimeSyncService: PayrollTimeSyncService,
  ) {}

  @Post('convert')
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
    summary: 'Convert verified collaborator time entries into payroll entries',
    description:
      'Ingests verified collaborator time logs, calculates base pay, overtime pay, and double overtime pay according to active collaborator contracts and merchant overtime rules, updates or creates active PayrollEntry records in the target payroll run, and enforces idempotency per (payroll_run_id, time_entry_id).',
  })
  @ApiBody({ type: ConvertTimeSyncDto })
  @ApiCreatedResponse({
    description:
      'Time entries successfully converted into active PayrollEntry records',
    type: ConvertTimeSyncResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Missing/invalid parameters, unverified or unclosed time entries, missing active contract, or time entries do not match the specified payroll run or merchant',
    type: ErrorResponse,
  })
  @ApiConflictResponse({
    description:
      'One or more time entries were already converted within the specified payroll run cycle',
    type: ErrorResponse,
  })
  @ApiNotFoundResponse({
    description: 'Target payroll run not found',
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
  async convert(
    @Body() dto: ConvertTimeSyncDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ConvertTimeSyncResponseDto> {
    return this.payrollTimeSyncService.convert(dto, merchantScopeOf(user));
  }
}
