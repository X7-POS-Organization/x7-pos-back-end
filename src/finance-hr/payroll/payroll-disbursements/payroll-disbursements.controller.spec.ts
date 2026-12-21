import {
  BadRequestException,
  StreamableFile,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Response as ExpressResponse } from 'express';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { FeatureAccessGuard } from 'src/auth/guards/feature-access.guard';
import { AuthenticatedUser } from 'src/auth/interfaces/authenticated-user.interface';
import { UserRole } from 'src/platform-saas/users/constants/role.enum';
import { Scope } from 'src/platform-saas/users/constants/scope.enum';
import { PayrollRunStatus } from '../payroll-runs/constants/payroll-run-status.enum';
import { BankRoutingFormat } from './constants/bank-routing-format.enum';
import { GenerateAchFileDto } from './dto/generate-ach-file.dto';
import { PayrollDisbursementsController } from './payroll-disbursements.controller';
import { PayrollDisbursementsService } from './payroll-disbursements.service';

describe('PayrollDisbursementsController', () => {
  let controller: PayrollDisbursementsController;

  const mockService = {
    generateAchFile: jest.fn(),
  };

  const merchantAdminUser: AuthenticatedUser = {
    id: 7,
    email: 'finance@merchant.test',
    role: UserRole.MERCHANT_ADMIN,
    scope: Scope.MERCHANT_WEB,
    merchant: { id: 5 },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PayrollDisbursementsController],
      providers: [
        { provide: PayrollDisbursementsService, useValue: mockService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(FeatureAccessGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PayrollDisbursementsController>(
      PayrollDisbursementsController,
    );
    jest.clearAllMocks();
  });

  it('sets secure download headers and returns a StreamableFile', async () => {
    const buffer = Buffer.from('NACHA_CONTENT', 'utf-8');
    mockService.generateAchFile.mockResolvedValue({
      disbursementId: 700,
      payrollRunId: 10,
      merchantId: 5,
      format: BankRoutingFormat.NACHA,
      fileName: 'payroll-run-10-nacha-20260116.ach',
      contentType: 'text/plain; charset=utf-8',
      buffer,
      checksumSha256: 'abc123',
      totalAmount: 1600,
      entryCount: 2,
      currency: 'USD',
      payrollRunStatus: PayrollRunStatus.PAID,
    });

    const headers: Record<string, string> = {};
    const mockRes = {
      setHeader: jest.fn((name: string, value: string) => {
        headers[name] = value;
      }),
    } as unknown as ExpressResponse;

    const dto: GenerateAchFileDto = {
      payroll_run_id: 10,
      bank_routing_format: BankRoutingFormat.NACHA,
    };

    const result = await controller.generateAchFile(
      dto,
      merchantAdminUser,
      mockRes,
    );

    expect(mockService.generateAchFile).toHaveBeenCalledWith(dto, 7, 5);
    expect(result).toBeInstanceOf(StreamableFile);
    expect(headers['Content-Type']).toBe('text/plain; charset=utf-8');
    expect(headers['Content-Disposition']).toBe(
      'attachment; filename="payroll-run-10-nacha-20260116.ach"',
    );
    expect(headers['Cache-Control']).toBe('private, no-store');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['X-Disbursement-Id']).toBe('700');
    expect(headers['X-Payroll-Run-Status']).toBe(PayrollRunStatus.PAID);
    expect(headers['X-Total-Amount']).toBe('1600.00');
    expect(headers['X-Entry-Count']).toBe('2');
  });

  describe('GenerateAchFileDto validation', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    });

    it.each([
      BankRoutingFormat.NACHA,
      BankRoutingFormat.CSV,
      BankRoutingFormat.ISO20022,
    ])('accepts valid format %s', async (format) => {
      const dto = (await pipe.transform(
        { payroll_run_id: 10, bank_routing_format: format },
        { type: 'body', metatype: GenerateAchFileDto },
      )) as GenerateAchFileDto;

      expect(dto.payroll_run_id).toBe(10);
      expect(dto.bank_routing_format).toBe(format);
    });

    it.each([
      ['missing payroll_run_id', { bank_routing_format: 'NACHA' }],
      ['missing bank_routing_format', { payroll_run_id: 10 }],
      [
        'invalid bank_routing_format',
        { payroll_run_id: 10, bank_routing_format: 'SWIFT' },
      ],
      [
        'non-positive payroll_run_id',
        { payroll_run_id: 0, bank_routing_format: 'CSV' },
      ],
    ])('rejects %s with BadRequestException (400)', async (_label, payload) => {
      await expect(
        pipe.transform(payload, { type: 'body', metatype: GenerateAchFileDto }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
