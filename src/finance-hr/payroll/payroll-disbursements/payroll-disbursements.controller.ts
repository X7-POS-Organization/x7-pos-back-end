import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Res,
  StreamableFile,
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
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response as ExpressResponse } from 'express';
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
import { GenerateAchFileDto } from './dto/generate-ach-file.dto';
import { PayrollDisbursementsService } from './payroll-disbursements.service';

@ApiTags('Finance & HR - Payroll - Disbursements')
@ApiBearerAuth()
@ApiExtraModels(ErrorResponse)
@Controller('v1/payroll/disbursements')
@RequireFeature(SUBSCRIPTION_FEATURE_IDS.PAYROLL_RUNS)
@UseGuards(JwtAuthGuard, RolesGuard, FeatureAccessGuard)
export class PayrollDisbursementsController {
  constructor(
    private readonly payrollDisbursementsService: PayrollDisbursementsService,
  ) {}

  @Post('ach-file')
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
      'Generate ACH banking disbursement file (NACHA, CSV, or ISO20022) and mark payroll run as PAID',
    description:
      'Validates that the target PayrollRun is strictly in APPROVED status (403 Forbidden otherwise), generates a formatted ACH banking file stream in NACHA, CSV, or ISO20022 (pain.001.001.03) format, records an immutable disbursement tracking log with SHA-256 checksum, and transitions the parent PayrollRun from APPROVED to PAID atomically.',
  })
  @ApiProduces('text/plain', 'text/csv', 'application/xml')
  @ApiBody({ type: GenerateAchFileDto })
  @ApiCreatedResponse({
    description:
      'Downloadable ACH banking file stream (NACHA .ach, CSV .csv, or ISO20022 .xml)',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description:
      'Invalid payload, unsupported bank_routing_format, or payroll run has no payable entries',
    type: ErrorResponse,
  })
  @ApiUnauthorizedResponse({
    description: 'Unauthorized',
    type: ErrorResponse,
  })
  @ApiForbiddenResponse({
    description:
      'Forbidden - PayrollRun status is not APPROVED, merchant scope mismatch, or insufficient role',
    type: ErrorResponse,
  })
  @ApiNotFoundResponse({
    description: 'Target payroll run not found',
    type: ErrorResponse,
  })
  async generateAchFile(
    @Body() dto: GenerateAchFileDto,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<StreamableFile> {
    const result = await this.payrollDisbursementsService.generateAchFile(
      dto,
      user.id,
      merchantScopeOf(user),
    );

    res.setHeader('Content-Type', result.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.fileName}"`,
    );
    res.setHeader('Content-Length', String(result.buffer.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Disbursement-Id', String(result.disbursementId));
    res.setHeader('X-Payroll-Run-Id', String(result.payrollRunId));
    res.setHeader('X-Payroll-Run-Status', result.payrollRunStatus);
    res.setHeader('X-Disbursement-Format', result.format);
    res.setHeader('X-File-Checksum-SHA256', result.checksumSha256);
    res.setHeader('X-Total-Amount', result.totalAmount.toFixed(2));
    res.setHeader('X-Entry-Count', String(result.entryCount));

    return new StreamableFile(result.buffer, {
      type: result.contentType,
      disposition: `attachment; filename="${result.fileName}"`,
      length: result.buffer.length,
    });
  }
}
