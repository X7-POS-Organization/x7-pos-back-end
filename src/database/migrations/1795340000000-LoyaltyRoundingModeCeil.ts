import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds 'CEIL' to PostgreSQL loyalty_programs_points_rounding_mode_enum type.
 */
export class LoyaltyRoundingModeCeil1795340000000 implements MigrationInterface {
  name = 'LoyaltyRoundingModeCeil1795340000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."loyalty_programs_points_rounding_mode_enum" ADD VALUE IF NOT EXISTS 'CEIL';`,
    );
  }

  public async down(_queryRunner: QueryRunner): Promise<void> {
    // PostgreSQL does not support removing values from an enum without full recreation.
    // Preserved for rollback compatibility.
  }
}
