import { ForbiddenException, HttpStatus } from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';
import { UserRole } from 'src/platform-saas/users/constants/role.enum';
import { ROLES_KEY } from 'src/auth/decorators/roles.decorator';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { FeatureAccessGuard } from 'src/auth/guards/feature-access.guard';
import { FiscalLockGuard } from '../receipts/fiscal-lock/fiscal-lock.guard';
import {
  FISCAL_LOCK_SOURCE_KEY,
  FiscalLockSource,
} from '../receipts/fiscal-lock/fiscal-lock.constants';
import { ReceiptLoyaltyController } from './receipt-loyalty.controller';
import { ReceiptLoyaltyService } from './receipt-loyalty.service';

describe('ReceiptLoyaltyController (Historia 12)', () => {
  let controller: ReceiptLoyaltyController;
  const service = { applyLoyalty: jest.fn() };
  const user = {
    id: 7,
    email: 'cashier@x7.test',
    role: UserRole.MERCHANT_USER,
    merchant: { id: 1 },
  };
  const req = { user } as never;
  const body = {
    loyalty_customer_id: 5,
    coupon_code: 'WELCOME10',
    points_to_redeem: 500,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ReceiptLoyaltyController],
      providers: [{ provide: ReceiptLoyaltyService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(FeatureAccessGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(FiscalLockGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(ReceiptLoyaltyController);
  });

  it('exposes POST /v1/billing/receipts/:id/apply-loyalty answering 200 (global prefix api)', () => {
    const handler = ReceiptLoyaltyController.prototype.applyLoyalty;
    expect(Reflect.getMetadata('path', ReceiptLoyaltyController)).toBe(
      'v1/billing/receipts',
    );
    expect(Reflect.getMetadata('path', handler)).toBe(':id/apply-loyalty');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(
      HttpStatus.OK,
    );
  });

  it('protects apply-loyalty with the fiscal lock of the :id receipt', () => {
    expect(
      Reflect.getMetadata(
        FISCAL_LOCK_SOURCE_KEY,
        ReceiptLoyaltyController.prototype.applyLoyalty,
      ),
    ).toBe(FiscalLockSource.RECEIPT_PARAM);
  });

  it('merchant admins and users (cashiers) can apply loyalty rewards', () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        ReceiptLoyaltyController.prototype.applyLoyalty,
      ),
    ).toEqual([UserRole.MERCHANT_ADMIN, UserRole.MERCHANT_USER]);
  });

  it('forwards the body, the merchant and the actor', async () => {
    const response = { statusCode: 200 };
    service.applyLoyalty.mockResolvedValue(response);

    await expect(controller.applyLoyalty(120, body, req)).resolves.toBe(
      response,
    );
    expect(service.applyLoyalty).toHaveBeenCalledWith(120, body, 1, {
      id: 7,
      role: UserRole.MERCHANT_USER,
    });
  });

  it('rejects users without merchant', async () => {
    const noMerchant = { user: { ...user, merchant: undefined } } as never;
    await expect(
      controller.applyLoyalty(120, body, noMerchant),
    ).rejects.toThrow(ForbiddenException);
    expect(service.applyLoyalty).not.toHaveBeenCalled();
  });
});
