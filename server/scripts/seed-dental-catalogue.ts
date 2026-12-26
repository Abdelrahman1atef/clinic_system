import dotenv from 'dotenv';
dotenv.config();

import { assertNotProduction } from '../src/shared/deployment';
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../src/config/db-bypass';
import redisClient from '../src/config/redis';
import * as serviceService from '../src/modules/service/service.service';

assertNotProduction('seed-dental-catalogue');

const isRenderDatabase = (value: string | undefined): boolean => {
  if (!value) return false;
  try {
    return new URL(value).hostname.toLowerCase().endsWith('.render.com');
  } catch {
    return false;
  }
};

if (process.env.APP_ENV !== 'development' || !isRenderDatabase(process.env.DATABASE_URL) ||
  !isRenderDatabase(process.env.DATABASE_BYPASS_URL)) {
  throw new Error('Dental catalogue seeding requires APP_ENV=development and Render database URLs.');
}

const main = async () => {
  const organizations = await bypassPrisma.organization.findMany({ select: { id: true } });
  let branchesSeeded = 0;
  let servicesAdded = 0;
  for (const organization of organizations) {
    const branches = await bypassPrisma.branch.findMany({ where: { organization_id: organization.id }, orderBy: { created_at: 'asc' }, select: { id: true } });
    for (const branch of branches) {
      servicesAdded += await serviceService.seedBranchServices(branch.id, organization.id);
      branchesSeeded += 1;
    }
  }
  process.stdout.write(`Dental catalogue seeded: ${branchesSeeded} branches, ${servicesAdded} services added.\n`);
};

main().catch((error: unknown) => {
  process.stderr.write(`Dental catalogue seed failed: ${error instanceof Error ? error.message : 'unknown error'}\n`);
  process.exitCode = 1;
}).finally(async () => {
  await bypassPrisma.$disconnect();
  redisClient.disconnect();
});
