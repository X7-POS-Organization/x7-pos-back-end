import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { FeatureAccessGuard } from 'src/auth/guards/feature-access.guard';
import { AuthenticatedUser } from 'src/auth/interfaces/authenticated-user.interface';
import { UserRole } from 'src/platform-saas/users/constants/role.enum';
import { Scope } from 'src/platform-saas/users/constants/scope.enum';
import { ConvertTimeSyncDto } from './dto/convert-time-sync.dto';
import { PayrollTimeSyncController } from './payroll-time-sync.controller';
import { PayrollTimeSyncService } from './payroll-time-sync.service';

describe('PayrollTimeSyncController', () => {
  let controller: PayrollTimeSyncController;

  const mockService = {
    convert: jest.fn(),
  };

  const merchantAdminUser: AuthenticatedUser = {
    id: 1,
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
      controllers: [PayrollTimeSyncController],
      providers: [{ provide: PayrollTimeSyncService, useValue: mockService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(FeatureAccessGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PayrollTimeSyncController>(
      PayrollTimeSyncController,
    );
    jest.clearAllMocks();
  });

  it('delegates conversion with merchant scope for merchant admin', async () => {
    const dto: ConvertTimeSyncDto = {
      payroll_run_id: 10,
      merchant_id: 5,
      time_entry_ids: [101, 102],
    };
    const expected = { statusCode: 201, message: 'ok', data: {} };
    mockService.convert.mockResolvedValue(expected);

    const res = await controller.convert(dto, merchantAdminUser);

    expect(mockService.convert).toHaveBeenCalledWith(dto, 5);
    expect(res).toBe(expected);
  });

  it('delegates conversion without merchant restriction for portal admin', async () => {
    const dto: ConvertTimeSyncDto = {
      payroll_run_id: 10,
      merchant_id: 5,
      time_entry_ids: [101],
    };
    mockService.convert.mockResolvedValue({ statusCode: 201 });

    await controller.convert(dto, portalAdminUser);

    expect(mockService.convert).toHaveBeenCalledWith(dto, undefined);
  });

  describe('ConvertTimeSyncDto validation', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    });

    it('accepts a valid payload', async () => {
      const result = (await pipe.transform(
        { payroll_run_id: 1, merchant_id: 2, time_entry_ids: [10, 11] },
        { type: 'body', metatype: ConvertTimeSyncDto },
      )) as ConvertTimeSyncDto;

      expect(result.payroll_run_id).toBe(1);
      expect(result.merchant_id).toBe(2);
      expect(result.time_entry_ids).toEqual([10, 11]);
    });

    it.each([
      ['missing payroll_run_id', { merchant_id: 2, time_entry_ids: [10] }],
      ['missing merchant_id', { payroll_run_id: 1, time_entry_ids: [10] }],
      ['missing time_entry_ids', { payroll_run_id: 1, merchant_id: 2 }],
      [
        'empty time_entry_ids',
        { payroll_run_id: 1, merchant_id: 2, time_entry_ids: [] },
      ],
      [
        'duplicate time_entry_ids',
        { payroll_run_id: 1, merchant_id: 2, time_entry_ids: [10, 10] },
      ],
      [
        'non-positive time_entry_id',
        { payroll_run_id: 1, merchant_id: 2, time_entry_ids: [0] },
      ],
    ])('rejects %s with BadRequestException (400)', async (_label, payload) => {
      await expect(
        pipe.transform(payload, { type: 'body', metatype: ConvertTimeSyncDto }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
