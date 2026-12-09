import { ForbiddenException } from '@nestjs/common';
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
import { BillingPartnerAccountController } from './billing-partner-account.controller';
import { BillingPartnerAccountService } from './billing-partner-account.service';
import { PartnerSyncScope } from './constants/partner-sync.enums';

describe('BillingPartnerAccountController (Historia 11)', () => {
  let controller: BillingPartnerAccountController;
  const service = { assignPartner: jest.fn(), getStatement: jest.fn() };
  const user = {
    id: 7,
    email: 'cashier@x7.test',
    role: UserRole.MERCHANT_USER,
    merchant: { id: 1 },
  };
  const req = { user } as never;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [BillingPartnerAccountController],
      providers: [{ provide: BillingPartnerAccountService, useValue: service }],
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
    controller = module.get(BillingPartnerAccountController);
  });

  it('exposes /v1/billing/receipts/:id/assign-partner and /v1/billing/partners/:customer_id/statement (global prefix api)', () => {
    expect(Reflect.getMetadata('path', BillingPartnerAccountController)).toBe(
      'v1/billing',
    );
    expect(
      Reflect.getMetadata(
        'path',
        BillingPartnerAccountController.prototype.assignPartner,
      ),
    ).toBe('receipts/:id/assign-partner');
    expect(
      Reflect.getMetadata(
        'path',
        BillingPartnerAccountController.prototype.getStatement,
      ),
    ).toBe('partners/:customer_id/statement');
  });

  it('protects assign-partner with the fiscal lock of the :id receipt', () => {
    expect(
      Reflect.getMetadata(
        FISCAL_LOCK_SOURCE_KEY,
        BillingPartnerAccountController.prototype.assignPartner,
      ),
    ).toBe(FiscalLockSource.RECEIPT_PARAM);
    expect(
      Reflect.getMetadata(
        FISCAL_LOCK_SOURCE_KEY,
        BillingPartnerAccountController.prototype.getStatement,
      ),
    ).toBeUndefined();
  });

  it('PATCH assign-partner forwards the body, the merchant and the actor', async () => {
    const response = { statusCode: 200 };
    service.assignPartner.mockResolvedValue(response);
    const body = { customer_id: 12, company_id: 1 };

    await expect(controller.assignPartner(120, body, req)).resolves.toBe(
      response,
    );
    expect(service.assignPartner).toHaveBeenCalledWith(120, body, 1, {
      id: 7,
      role: UserRole.MERCHANT_USER,
    });
  });

  it('GET statement forwards the customer id, the merchant and the filters', async () => {
    service.getStatement.mockResolvedValue({ statusCode: 200 });
    const query = { scope: PartnerSyncScope.COMPANY, dateFrom: '2026-11-01' };

    await controller.getStatement(12, query, req);
    expect(service.getStatement).toHaveBeenCalledWith(12, 1, query);
  });

  it('rejects users without merchant', async () => {
    const noMerchant = { user: { ...user, merchant: undefined } } as never;
    await expect(
      controller.assignPartner(
        120,
        { customer_id: 12, company_id: 1 },
        noMerchant,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(controller.getStatement(12, {}, noMerchant)).rejects.toThrow(
      ForbiddenException,
    );
    expect(service.assignPartner).not.toHaveBeenCalled();
    expect(service.getStatement).not.toHaveBeenCalled();
  });

  it('merchant admins and users can assign partners and read statements', () => {
    for (const handler of [
      BillingPartnerAccountController.prototype.assignPartner,
      BillingPartnerAccountController.prototype.getStatement,
    ]) {
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([
        UserRole.MERCHANT_ADMIN,
        UserRole.MERCHANT_USER,
      ]);
    }
  });
});
