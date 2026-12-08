import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Historia 11 (Billing API) — asignación de socio: enlace del recibo con el perfil de compañía.
 *
 * PATCH /api/v1/billing/receipts/:id/assign-partner recibe { customer_id, company_id } y enlaza
 * el recibo con el directorio CORE de Business Partners. customer_id ya existía
 * (1794800000000-ReceiptBusinessPartnerLink); aquí se agrega la compañía:
 * - company_id: compañía (tabla "company") del cliente corporativo al que se asigna el recibo.
 *   NULL = el recibo no fue asignado con assign-partner.
 * - ON DELETE SET NULL: borrar la compañía no borra el recibo; solo pierde el enlace.
 * - Índice para el estado de cuenta y los filtros por compañía.
 *
 * down(): borra la FK, el índice y la columna.
 */
export class ReceiptCompanyLink1795320000000 implements MigrationInterface {
  name = 'ReceiptCompanyLink1795320000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "receipts" ADD "company_id" integer`);
    await queryRunner.query(
      `ALTER TABLE "receipts" ADD CONSTRAINT "FK_receipts_company_id" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_receipts_company_id" ON "receipts" ("company_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_receipts_company_id"`);
    await queryRunner.query(
      `ALTER TABLE "receipts" DROP CONSTRAINT "FK_receipts_company_id"`,
    );
    await queryRunner.query(`ALTER TABLE "receipts" DROP COLUMN "company_id"`);
  }
}
