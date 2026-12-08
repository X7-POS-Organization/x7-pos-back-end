import { QueryRunner } from 'typeorm';
import { ReceiptCompanyLink1795320000000 } from './migrations/1795320000000-ReceiptCompanyLink';

describe('ReceiptCompanyLink1795320000000 (Historia 11 — assign-partner)', () => {
  const migration = new ReceiptCompanyLink1795320000000();
  const runner = () => {
    const query = jest.fn().mockResolvedValue(undefined);
    return { query, qr: { query } as unknown as QueryRunner };
  };
  const statements = (query: jest.Mock) =>
    query.mock.calls.map((call) => String(call[0]));

  it('up() adds receipts.company_id as a nullable FK to company with SET NULL and an index', async () => {
    const { query, qr } = runner();
    await migration.up(qr);

    expect(statements(query)).toEqual([
      'ALTER TABLE "receipts" ADD "company_id" integer',
      'ALTER TABLE "receipts" ADD CONSTRAINT "FK_receipts_company_id" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE SET NULL ON UPDATE NO ACTION',
      'CREATE INDEX "IDX_receipts_company_id" ON "receipts" ("company_id")',
    ]);
  });

  it('down() drops the index, the FK and the column in reverse order', async () => {
    const { query, qr } = runner();
    await migration.down(qr);

    expect(statements(query)).toEqual([
      'DROP INDEX "public"."IDX_receipts_company_id"',
      'ALTER TABLE "receipts" DROP CONSTRAINT "FK_receipts_company_id"',
      'ALTER TABLE "receipts" DROP COLUMN "company_id"',
    ]);
  });
});
