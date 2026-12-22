import 'reflect-metadata';
import dataSource from './data-source';
import { seedReferenceData } from './seeds/reference-data.seed';
import { seedAdmin } from './seeds/admin.seed';
import { seedDemoOperations } from './seeds/demo-operations.seed';
import { seedDemoLoyaltyActivity } from './seeds/demo-loyalty-activity.seed';

/**
 * Database seed entry point:
 *   npm run seed:reference   plans, applications, and features with fixed IDs (required in all environments)
 *   npm run seed:admin       initial portal_admin (SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD)
 *   npm run seed:demo        demo operational data for all merchants (development/demo only)
 * Uses DB_* variables (.env if present, otherwise environment variables).
 */
async function main(command: string | undefined): Promise<void> {
  if (command !== 'reference' && command !== 'admin' && command !== 'demo') {
    throw new Error('Usage: node dist/database/seed.js <reference|admin|demo>');
  }
  await dataSource.initialize();
  try {
    if (command === 'reference') {
      await seedReferenceData(dataSource);
      console.log('Reference data loaded.');
      return;
    }
    if (command === 'demo') {
      await seedDemoOperations(dataSource);
      await seedDemoLoyaltyActivity(dataSource);
      return;
    }
    const result = await seedAdmin(dataSource, {
      email: process.env.SEED_ADMIN_EMAIL,
      password: process.env.SEED_ADMIN_PASSWORD,
    });
    console.log(
      result.created
        ? `portal_admin ${result.email} created (id ${result.userId}).`
        : `A portal_admin already exists (${result.existingEmail}); nothing was created.`,
    );
  } finally {
    await dataSource.destroy();
  }
}

main(process.argv[2]).catch((err: Error) => {
  console.error(`Seed failed: ${err.message}`);
  process.exit(1);
});
