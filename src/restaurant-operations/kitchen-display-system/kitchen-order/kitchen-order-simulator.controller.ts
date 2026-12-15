import {
  Controller,
  Post,
  Body,
  Request,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { Scopes } from 'src/auth/decorators/scopes.decorator';
import { UserRole } from 'src/platform-saas/users/constants/role.enum';
import { Scope } from 'src/platform-saas/users/constants/scope.enum';
import { Request as ExpressRequest } from 'express';
import { AuthenticatedUser } from 'src/auth/interfaces/authenticated-user.interface';
import { KitchenOrderService } from './kitchen-order.service';

type AuthenticatedRequest = ExpressRequest & { user: AuthenticatedUser };

@ApiTags('Kitchen Orders (Dev Simulator)')
@ApiBearerAuth()
@Controller('kitchen-orders')
@UseGuards(JwtAuthGuard, RolesGuard)
export class KitchenOrderSimulatorController {
  constructor(private readonly kitchenOrderService: KitchenOrderService) {}

  @Post('reset-test-data')
  @Roles(UserRole.MERCHANT_ADMIN, UserRole.MERCHANT_USER)
  @Scopes(
    Scope.ADMIN_PORTAL,
    Scope.MERCHANT_WEB,
    Scope.MERCHANT_ANDROID,
    Scope.MERCHANT_IOS,
    Scope.MERCHANT_CLOVER,
  )
  @ApiOperation({
    summary: 'Isolated dev simulator: Reset and re-seed KDS test data',
    description:
      'Separate developer testing controller scoped to the authenticated user merchant. Delete this file to remove KDS simulator from backend.',
  })
  async resetTestData(
    @Request() req: AuthenticatedRequest,
    @Body()
    body?: {
      mode?: 'seed' | 'clear' | 'simple' | 'multi' | 'multi2' | 'allergy';
    },
  ) {
    const merchantId = req.user?.merchant?.id;
    if (!merchantId) {
      throw new BadRequestException(
        'Authenticated user is not associated with a merchant.',
      );
    }

    return this.kitchenOrderService.resetTestData(
      merchantId,
      body?.mode || 'seed',
    );
  }
}
