import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Payroll Tips Sync audit trail (`payroll_tip_sync_logs`).
 *
 * Records every execution of `POST /api/v1/payroll/tips/sync`, capturing the acting user ID,
 * execution timestamp, optional shift filter, override mode, aggregated counts, and before/after
 * snapshots of updated `payroll_entries.tips_amount` values for accounting traceability.
 *
 * down(): drops the table along with its indexes, constraints, and audit entries.
 */
export class PayrollTipSyncLogs1795350000000 implements MigrationInterface {
  name = 'PayrollTipSyncLogs1795350000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "payroll_tip_sync_logs" (
        "id" SERIAL NOT NULL,
        "payroll_run_id" integer NOT NULL,
        "merchant_id" integer NOT NULL,
        "shift_id" integer,
        "executed_by_user_id" integer NOT NULL,
        "override_existing" boolean NOT NULL DEFAULT false,
        "allocations_count" integer NOT NULL DEFAULT '0',
        "settlements_count" integer NOT NULL DEFAULT '0',
        "entries_updated_count" integer NOT NULL DEFAULT '0',
        "entries_skipped_count" integer NOT NULL DEFAULT '0',
        "total_tips_synced" numeric(12,2) NOT NULL DEFAULT '0',
        "details" jsonb,
        "executed_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payroll_tip_sync_logs_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payroll_tip_sync_logs_payroll_run_id" FOREIGN KEY ("payroll_run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_payroll_tip_sync_logs_merchant_id" FOREIGN KEY ("merchant_id") REFERENCES "merchant"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_payroll_tip_sync_logs_shift_id" FOREIGN KEY ("shift_id") REFERENCES "shift"("id") ON DELETE SET NULL ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_payroll_tip_sync_logs_run_executed" ON "payroll_tip_sync_logs" ("payroll_run_id", "executed_at", "id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_payroll_tip_sync_logs_merchant_executed" ON "payroll_tip_sync_logs" ("merchant_id", "executed_at")`,
    );
    await queryRunner.query(
      `ALTER TABLE "payroll_tip_sync_logs" ENABLE ROW LEVEL SECURITY`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "payroll_tip_sync_logs"`);
  }
}
