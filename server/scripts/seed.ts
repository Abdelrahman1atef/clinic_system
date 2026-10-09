import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config();

// Imported after dotenv so the shared Prisma client and env validation see the .env values.
import { assertNotProduction } from '../src/shared/deployment';

// 026 (R10, FR-009): the development seed never runs against a production deployment.
assertNotProduction('seed');

import prisma from '../src/config/db';
import { provisionDefaultRoles, syncCatalogue } from '../src/modules/permission/permission.service';
import { seedOrganization } from '../src/modules/clinical-catalog/clinical-catalog.service';
import { seedOrganization as seedCommunication } from '../src/modules/communication/communication.service';
import { seedBranchServices } from '../src/modules/service/service.service';

/**
 * Bootstrap seed — safe to run repeatedly (every step is an upsert).
 * Creates the first organisation, its main branch, the permission catalogue, the six system roles
 * (spec §6 rule 1 / §20) and one owner account.
 */
const ORG_NAME = 'Main Clinic HQ';
const BRANCH_CODE = 'RUH-01';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@clinic.com';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'password123';

async function main() {
  const existingOrg = await prisma.organization.findFirst({ where: { name: ORG_NAME } });
  const org = existingOrg
    ? await prisma.organization.update({
        where: { id: existingOrg.id },
        data: { email: 'admin@clinic.com', phone: '+966500000000' },
      })
    : await prisma.organization.create({
        data: { name: ORG_NAME, email: 'admin@clinic.com', phone: '+966500000000' },
      });

  const existingBranch = await prisma.branch.findFirst({ where: { organization_id: org.id, code: BRANCH_CODE } });
  const branch = existingBranch
    ? existingBranch
    : await prisma.branch.create({
        data: { organization_id: org.id, name: 'Riyadh Branch', code: BRANCH_CODE, is_main: true, country: 'SA' },
      });

  await syncCatalogue();
  await provisionDefaultRoles(org.id);
  await seedOrganization(org.id);
  // 023 research R9: default message templates (Arabic and English) and the six automation rows — insert-only.
  const communication = await seedCommunication(org.id);
  const owner = await prisma.role.findUniqueOrThrow({ where: { organization_id_slug: { organization_id: org.id, slug: 'owner' } } });

  const password_hash = await bcrypt.hash(ADMIN_PASSWORD, 10);
  const user = await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: { status: 'active' },
    create: {
      organization_id: org.id,
      branch_id: branch.id,
      first_name: 'Admin',
      last_name: 'User',
      email: ADMIN_EMAIL,
      password_hash,
    },
  });
  await prisma.userRole.upsert({
    where: { user_id_role_id: { user_id: user.id, role_id: owner.id } },
    update: {},
    create: { user_id: user.id, role_id: owner.id },
  });

  // Spec §9 research R9: default dental catalogue so procedures have something to pick from before billing; each
  // service carries the kind that pre-fills procedures (010 R29, 021 US6 R14). Insert-only by name (service.seed.ts).
  const servicesAdded = await seedBranchServices(branch.id, org.id);

  const roles = await prisma.role.count({ where: { organization_id: org.id, is_system: true } });
  const permissions = await prisma.permission.count();
  console.log(
    `Seed complete: org=${org.name} (${existingOrg ? 'existing' : 'created'}), branch=${branch.code}, ` +
      `permissions=${permissions}, system roles=${roles}, services added=${servicesAdded}, ` +
      `message templates added=${communication.templates}, automations added=${communication.automations}, owner=${user.email}${existingOrg ? '' : ` (password: ${ADMIN_PASSWORD})`}`
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
