import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Historia 12 (Billing API) — redención de lealtad y cupones sobre un recibo.
 *
 * POST /api/v1/billing/receipts/:id/apply-loyalty descuenta del recibo el valor de un cupón y
 * de los puntos canjeados. Ese descuento es de nivel recibo (no pertenece a ninguna línea), así
 * que se guarda aparte para que el motor de cálculo (Historia 10) lo vuelva a sumar a
 * total_discount en cada recálculo en vez de perderlo:
 * - loyalty_discount: decimal(12,2) NOT NULL DEFAULT 0, acumulado de cupones + puntos aplicados.
 *   total_discount = Σ descuentos de línea + loyalty_discount;
 *   grand_total = subtotal + total_tax − total_discount.
 *
 * Los recibos existentes quedan con 0 (sus totales no cambian).
 *
 * down(): borra la columna.
 */
export class ReceiptLoyaltyDiscount1795330000000 implements MigrationInterface {
  name = 'ReceiptLoyaltyDiscount1795330000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "receipts" ADD "loyalty_discount" numeric(12,2) NOT NULL DEFAULT '0'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "receipts" DROP COLUMN "loyalty_discount"`,
    );
  }
}
