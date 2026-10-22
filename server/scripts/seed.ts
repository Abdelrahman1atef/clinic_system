import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config();

// Imported after dotenv so the shared Prisma client and env validation see the .env values.
import { assertNotProduction } from '../src/shared/deployment';

// 026 (R10, FR-009): the development seed never runs against a production deployment.
assertNotProduction('seed');

// 028: the seed spans organisations — the audited bypass client; service calls run as the organisation.
import prisma from '../src/config/db-bypass';
import { runAsOrganization } from '../src/shared/request-context';
import { provisionDefaultRoles, syncCatalogue } from '../src/modules/permission/permission.service';
import { seedOrganization } from '../src/modules/clinical-catalog/clinical-catalog.service';
import { seedOrganization as seedCommunication } from '../src/modules/communication/communication.service';
import { seedBranchServices } from '../src/modules/service/service.service';
import { seedRegistry } from '../src/modules/specialty/specialty.seed';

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

  // 028: the starter registry, and Dentistry for the seeded clinic (the migration only covers clinics that existed then).
  await seedRegistry();
  const dentistry = await prisma.specialty.findUnique({ where: { slug: 'dentistry' }, select: { id: true } });
  if (dentistry && (await prisma.organizationSpecialty.count({ where: { organization_id: org.id } })) === 0) {
    await prisma.organizationSpecialty.create({ data: { organization_id: org.id, specialty_id: dentistry.id, is_primary: true } });
  }

  const communication = await runAsOrganization(org.id, async () => {
    await syncCatalogue();
    await provisionDefaultRoles(org.id);
    await seedOrganization(org.id);
    // 023 research R9: default message templates (Arabic and English) and the six automation rows — insert-only.
    return seedCommunication(org.id);
  });
  const rolesList = [
    { slug: 'admin', count: 1, title: 'Admin' },
    { slug: 'doctor', count: 2, title: 'Doctor' },
    { slug: 'assistant', count: 2, title: 'Assistant' },
    { slug: 'receptionist', count: 2, title: 'Receptionist' },
    { slug: 'accountant', count: 2, title: 'Accountant' },
  ];

  const defaultPasswordHash = await bcrypt.hash('password123', 10);

  // Always seed the primary Owner account
  const ownerRole = await prisma.role.findUniqueOrThrow({
    where: { organization_id_slug: { organization_id: org.id, slug: 'owner' } },
  });
  const ownerUser = await prisma.user.upsert({
    where: { organization_id_email: { organization_id: org.id, email: ADMIN_EMAIL } },
    update: { status: 'active' },
    create: {
      organization_id: org.id,
      branch_id: branch.id,
      first_name: 'Admin',
      last_name: 'Owner',
      email: ADMIN_EMAIL,
      password_hash: defaultPasswordHash,
    },
  });
  await prisma.userRole.upsert({
    where: { user_id_role_id: { user_id: ownerUser.id, role_id: ownerRole.id } },
    update: {},
    create: { user_id: ownerUser.id, role_id: ownerRole.id },
  });

  // Seed specified counts per role (1 Admin, 2 Doctors, 2 for each other role)
  let createdUsersCount = 1; // starting with owner
  for (const item of rolesList) {
    const roleRecord = await prisma.role.findUniqueOrThrow({
      where: { organization_id_slug: { organization_id: org.id, slug: item.slug } },
    });

    for (let i = 1; i <= item.count; i++) {
      const email = `${item.slug}${i === 1 && item.count === 1 ? '' : i}@clinic.com`;
      const firstName = item.title;
      const lastName = `User ${i}`;

      // Reception walk (US-REC-03/04): seeded doctors are bookable — without the provider flag the booking and walk-in
      // doctor lists were empty. An existing seeded doctor is repaired on the next run.
      const isProvider = item.slug === 'doctor';
      const seededUser = await prisma.user.upsert({
        where: { organization_id_email: { organization_id: org.id, email } },
        update: { status: 'active', ...(isProvider ? { is_provider: true } : {}) },
        create: {
          organization_id: org.id,
          branch_id: branch.id,
          first_name: firstName,
          last_name: lastName,
          email,
          password_hash: defaultPasswordHash,
          is_provider: isProvider,
        },
      });

      await prisma.userRole.upsert({
        where: { user_id_role_id: { user_id: seededUser.id, role_id: roleRecord.id } },
        update: {},
        create: { user_id: seededUser.id, role_id: roleRecord.id },
      });

      createdUsersCount++;
    }
  }

  // Spec §9 research R9: default dental catalogue so procedures have something to pick from before billing
  const servicesAdded = await runAsOrganization(org.id, () => seedBranchServices(branch.id, org.id));

  const roles = await prisma.role.count({ where: { organization_id: org.id, is_system: true } });
  const permissions = await prisma.permission.count();
  console.log(
    `Seed complete: org=${org.name}, branch=${branch.code}, ` +
      `total users seeded=${createdUsersCount}, permissions=${permissions}, system roles=${roles}, ` +
      `services added=${servicesAdded}, message templates added=${communication.templates}, automations added=${communication.automations}`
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
