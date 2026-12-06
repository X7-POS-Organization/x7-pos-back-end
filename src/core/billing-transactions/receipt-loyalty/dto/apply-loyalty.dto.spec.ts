import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ApplyLoyaltyDto } from './apply-loyalty.dto';

const errorsFor = async (body: Record<string, unknown>) =>
  (await validate(plainToInstance(ApplyLoyaltyDto, body))).map(
    (error) => error.property,
  );

describe('ApplyLoyaltyDto (Historia 12 de Billing API)', () => {
  const valid = {
    loyalty_customer_id: 5,
    coupon_code: 'WELCOME10',
    points_to_redeem: 500,
  };

  it('accepts { loyalty_customer_id, coupon_code, points_to_redeem }', async () => {
    await expect(errorsFor(valid)).resolves.toEqual([]);
  });

  it('accepts only a coupon or only points', async () => {
    await expect(
      errorsFor({ loyalty_customer_id: 5, coupon_code: 'WELCOME10' }),
    ).resolves.toEqual([]);
    await expect(
      errorsFor({ loyalty_customer_id: 5, points_to_redeem: 100 }),
    ).resolves.toEqual([]);
  });

  it('requires a positive integer loyalty_customer_id', async () => {
    await expect(errorsFor({ coupon_code: 'X' })).resolves.toEqual([
      'loyalty_customer_id',
    ]);
    for (const loyalty_customer_id of [0, -2, 1.5, 'abc']) {
      await expect(
        errorsFor({ ...valid, loyalty_customer_id }),
      ).resolves.toEqual(['loyalty_customer_id']);
    }
  });

  it('rejects negative or fractional points and non-string / too long coupon codes', async () => {
    for (const points_to_redeem of [-1, 10.5, 'many']) {
      await expect(errorsFor({ ...valid, points_to_redeem })).resolves.toEqual([
        'points_to_redeem',
      ]);
    }
    for (const coupon_code of [123, 'X'.repeat(51)]) {
      await expect(errorsFor({ ...valid, coupon_code })).resolves.toEqual([
        'coupon_code',
      ]);
    }
  });
});
