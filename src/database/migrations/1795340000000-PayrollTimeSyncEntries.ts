import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Payroll Time-Sync conversion ledger (`payroll_time_sync_entries`).
 *
 * Records every verified `time_entries` row converted into a `payroll_entries` row for a given
 * `payroll_runs` cycle via `POST /api/v1/payroll/time-sync/convert`, including the calculated
 * hours breakdown, applied hourly rate, and resulting base / overtime / double-overtime pay.
 *
 * The unique constraint `UQ_payroll_time_sync_run_time_entry` on `(payroll_run_id, time_entry_id)`
 * enforces the idempotency guard at the database level so the same time entry cannot be converted
 * twice inside the same payroll run cycle.
 *
 * down(): drops the table along with its indexes, constraints, and records.
 */
export class PayrollTimeSyncEntries1795340000000 implements MigrationInterface {
  name = 'PayrollTimeSyncEntries1795340000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "payroll_time_sync_entries" (
        "id" SERIAL NOT NULL,
        "payroll_run_id" integer NOT NULL,
        "payroll_entry_id" integer NOT NULL,
        "time_entry_id" integer NOT NULL,
        "merchant_id" integer NOT NULL,
        "collaborator_id" integer NOT NULL,
        "net_worked_hours" numeric(6,2) NOT NULL DEFAULT '0',
        "regular_hours" numeric(6,2) NOT NULL DEFAULT '0',
        "overtime_hours" numeric(6,2) NOT NULL DEFAULT '0',
        "double_overtime_hours" numeric(6,2) NOT NULL DEFAULT '0',
        "hourly_rate" numeric(12,2) NOT NULL DEFAULT '0',
        "base_pay" numeric(12,2) NOT NULL DEFAULT '0',
        "overtime_pay" numeric(12,2) NOT NULL DEFAULT '0',
        "double_overtime_pay" numeric(12,2) NOT NULL DEFAULT '0',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_payroll_time_sync_run_time_entry" UNIQUE ("payroll_run_id", "time_entry_id"),
        CONSTRAINT "PK_payroll_time_sync_entries_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payroll_time_sync_entries_payroll_run_id" FOREIGN KEY ("payroll_run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_payroll_time_sync_entries_payroll_entry_id" FOREIGN KEY ("payroll_entry_id") REFERENCES "payroll_entries"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_payroll_time_sync_entries_time_entry_id" FOREIGN KEY ("time_entry_id") REFERENCES "time_entries"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_payroll_time_sync_entries_merchant_id" FOREIGN KEY ("merchant_id") REFERENCES "merchant"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_payroll_time_sync_entries_collaborator_id" FOREIGN KEY ("collaborator_id") REFERENCES "collaborator"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_payroll_time_sync_payroll_entry" ON "payroll_time_sync_entries" ("payroll_entry_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_payroll_time_sync_run_collaborator" ON "payroll_time_sync_entries" ("payroll_run_id", "collaborator_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "payroll_time_sync_entries" ENABLE ROW LEVEL SECURITY`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "payroll_time_sync_entries"`);
  }
}
