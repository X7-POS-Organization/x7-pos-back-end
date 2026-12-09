import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AssignReceiptPartnerDto } from './assign-receipt-partner.dto';
import { PartnerStatementQueryDto } from './partner-statement-query.dto';

const errorsFor = async <T extends object>(
  type: new () => T,
  body: Record<string, unknown>,
) =>
  (await validate(plainToInstance(type, body))).map((error) => error.property);

describe('Historia 11 — DTOs de assign-partner y estado de cuenta', () => {
  describe('AssignReceiptPartnerDto', () => {
    it('accepts { customer_id, company_id }', async () => {
      await expect(
        errorsFor(AssignReceiptPartnerDto, { customer_id: 12, company_id: 1 }),
      ).resolves.toEqual([]);
    });

    it('requires both ids', async () => {
      await expect(errorsFor(AssignReceiptPartnerDto, {})).resolves.toEqual([
        'customer_id',
        'company_id',
      ]);
    });

    it('rejects non-integer or non-positive ids', async () => {
      for (const value of [0, -1, 1.5, 'abc']) {
        await expect(
          errorsFor(AssignReceiptPartnerDto, {
            customer_id: value,
            company_id: 1,
          }),
        ).resolves.toEqual(['customer_id']);
        await expect(
          errorsFor(AssignReceiptPartnerDto, {
            customer_id: 12,
            company_id: value,
          }),
        ).resolves.toEqual(['company_id']);
      }
    });
  });

  describe('PartnerStatementQueryDto', () => {
    it('accepts no filters, a scope and a date range', async () => {
      await expect(errorsFor(PartnerStatementQueryDto, {})).resolves.toEqual(
        [],
      );
      await expect(
        errorsFor(PartnerStatementQueryDto, {
          scope: 'company',
          merchantId: 2,
          dateFrom: '2026-11-01',
          dateTo: '2026-11-30',
        }),
      ).resolves.toEqual([]);
    });

    it('rejects an unknown scope and malformed dates', async () => {
      await expect(
        errorsFor(PartnerStatementQueryDto, { scope: 'world' }),
      ).resolves.toEqual(['scope']);
      await expect(
        errorsFor(PartnerStatementQueryDto, {
          dateFrom: '01/11/2026',
          dateTo: '2026-02-30',
        }),
      ).resolves.toEqual(['dateFrom', 'dateTo']);
    });
  });
});
