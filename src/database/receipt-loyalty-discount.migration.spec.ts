import { QueryRunner } from 'typeorm';
import { ReceiptLoyaltyDiscount1795330000000 } from './migrations/1795330000000-ReceiptLoyaltyDiscount';

describe('ReceiptLoyaltyDiscount1795330000000 (Historia 12 — apply-loyalty)', () => {
  const migration = new ReceiptLoyaltyDiscount1795330000000();
  const runner = () => {
    const query = jest.fn().mockResolvedValue(undefined);
    return { query, qr: { query } as unknown as QueryRunner };
  };
  const statements = (query: jest.Mock) =>
    query.mock.calls.map((call) => String(call[0]));

  it('up() adds receipts.loyalty_discount as decimal(12,2) NOT NULL DEFAULT 0', async () => {
    const { query, qr } = runner();
    await migration.up(qr);

    expect(statements(query)).toEqual([
      `ALTER TABLE "receipts" ADD "loyalty_discount" numeric(12,2) NOT NULL DEFAULT '0'`,
    ]);
  });

  it('down() drops the column', async () => {
    const { query, qr } = runner();
    await migration.down(qr);

    expect(statements(query)).toEqual([
      'ALTER TABLE "receipts" DROP COLUMN "loyalty_discount"',
    ]);
  });
});
