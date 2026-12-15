import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Payroll ACH Disbursements tracking table (`payroll_disbursements`).
 *
 * Records every ACH banking file (`NACHA`, `CSV`, `ISO20022`) generated via
 * `POST /api/v1/payroll/disbursements/ach-file`, including acting user ID, SHA-256 file checksum,
 * entry count, total disbursed net amount, and generation timestamp.
 *
 * down(): drops the table along with its indexes, constraints, and tracking rows.
 */
export class PayrollDisbursements1795360000000 implements MigrationInterface {
  name = 'PayrollDisbursements1795360000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "payroll_disbursements" (
        "id" SERIAL NOT NULL,
        "payroll_run_id" integer NOT NULL,
        "company_id" integer NOT NULL,
        "merchant_id" integer NOT NULL,
        "generated_by_user_id" integer NOT NULL,
        "bank_routing_format" character varying(20) NOT NULL,
        "file_name" character varying(255) NOT NULL,
        "content_type" character varying(100) NOT NULL,
        "file_checksum_sha256" character varying(64) NOT NULL,
        "file_size_bytes" integer NOT NULL DEFAULT '0',
        "currency" character varying(10) NOT NULL DEFAULT 'USD',
        "entry_count" integer NOT NULL DEFAULT '0',
        "total_amount" numeric(12,2) NOT NULL DEFAULT '0',
        "status" character varying(30) NOT NULL DEFAULT 'dispatched',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payroll_disbursements_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payroll_disbursements_payroll_run_id" FOREIGN KEY ("payroll_run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_payroll_disbursements_company_id" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_payroll_disbursements_merchant_id" FOREIGN KEY ("merchant_id") REFERENCES "merchant"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_payroll_disbursements_run_created" ON "payroll_disbursements" ("payroll_run_id", "created_at", "id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_payroll_disbursements_merchant_created" ON "payroll_disbursements" ("merchant_id", "created_at")`,
    );
    await queryRunner.query(
      `ALTER TABLE "payroll_disbursements" ENABLE ROW LEVEL SECURITY`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "payroll_disbursements"`);
  }
}
