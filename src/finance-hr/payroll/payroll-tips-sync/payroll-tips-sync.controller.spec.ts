import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { FeatureAccessGuard } from 'src/auth/guards/feature-access.guard';
import { AuthenticatedUser } from 'src/auth/interfaces/authenticated-user.interface';
import { UserRole } from 'src/platform-saas/users/constants/role.enum';
import { Scope } from 'src/platform-saas/users/constants/scope.enum';
import { SyncPayrollTipsDto } from './dto/sync-payroll-tips.dto';
import { PayrollTipsSyncController } from './payroll-tips-sync.controller';
import { PayrollTipsSyncService } from './payroll-tips-sync.service';

describe('PayrollTipsSyncController', () => {
  let controller: PayrollTipsSyncController;

  const mockService = {
    sync: jest.fn(),
  };

  const merchantAdminUser: AuthenticatedUser = {
    id: 7,
    email: 'admin@merchant.test',
    role: UserRole.MERCHANT_ADMIN,
    scope: Scope.MERCHANT_WEB,
    merchant: { id: 5 },
  };

  const portalAdminUser: AuthenticatedUser = {
    id: 2,
    email: 'portal@platform.test',
    role: UserRole.PORTAL_ADMIN,
    scope: Scope.ADMIN_PORTAL,
    merchant: { id: 1 },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PayrollTipsSyncController],
      providers: [{ provide: PayrollTipsSyncService, useValue: mockService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(FeatureAccessGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PayrollTipsSyncController>(
      PayrollTipsSyncController,
    );
    jest.clearAllMocks();
  });

  it('delegates sync with actor user ID and merchant scope for merchant admin', async () => {
    const dto: SyncPayrollTipsDto = {
      payroll_run_id: 10,
      shift_id: 3,
      override_existing: true,
    };
    const expected = { statusCode: 201, message: 'ok', data: {} };
    mockService.sync.mockResolvedValue(expected);

    const res = await controller.sync(dto, merchantAdminUser);

    expect(mockService.sync).toHaveBeenCalledWith(dto, 7, 5);
    expect(res).toBe(expected);
  });

  it('delegates sync with undefined merchant scope for portal admin', async () => {
    const dto: SyncPayrollTipsDto = { payroll_run_id: 10 };
    mockService.sync.mockResolvedValue({ statusCode: 201 });

    await controller.sync(dto, portalAdminUser);

    expect(mockService.sync).toHaveBeenCalledWith(dto, 2, undefined);
  });

  describe('SyncPayrollTipsDto validation', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    });

    it('accepts minimal payload and defaults override_existing to false', async () => {
      const result = (await pipe.transform(
        { payroll_run_id: 10 },
        { type: 'body', metatype: SyncPayrollTipsDto },
      )) as SyncPayrollTipsDto;

      expect(result.payroll_run_id).toBe(10);
      expect(result.shift_id).toBeUndefined();
      expect(result.override_existing).toBe(false);
    });

    it('accepts full payload with shift_id and override_existing', async () => {
      const result = (await pipe.transform(
        { payroll_run_id: 10, shift_id: 4, override_existing: true },
        { type: 'body', metatype: SyncPayrollTipsDto },
      )) as SyncPayrollTipsDto;

      expect(result.payroll_run_id).toBe(10);
      expect(result.shift_id).toBe(4);
      expect(result.override_existing).toBe(true);
    });

    it.each([
      ['missing payroll_run_id', {}],
      ['non-positive payroll_run_id', { payroll_run_id: 0 }],
      ['non-positive shift_id', { payroll_run_id: 1, shift_id: 0 }],
    ])('rejects %s with BadRequestException (400)', async (_label, payload) => {
      await expect(
        pipe.transform(payload, { type: 'body', metatype: SyncPayrollTipsDto }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
