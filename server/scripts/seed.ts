import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config();

// Imported after dotenv so the shared Prisma client and env validation see the .env values.
import { assertNotProduction } from '../src/shared/deployment';

// 026 (R10, FR-009): the development seed never runs against a production deployment.
assertNotProduction('seed');

// 028: the seed spans organisations — the audited bypass client; service calls run as the organisation.
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `bypassPrisma` here.
import { bypassDb as bypassPrisma } from '../src/config/db-bypass';
import { runAsOrganization } from '../src/shared/request-context';
import { provisionDefaultRoles, syncCatalogue } from '../src/modules/permission/permission.service';
import { seedOrganization } from '../src/modules/clinical-catalog/clinical-catalog.service';
import { seedOrganization as seedCommunication } from '../src/modules/communication/communication.service';
import { seedOrganization as seedTextSuggestions } from '../src/modules/text-suggestion/text-suggestion.service';
import { seedBranchServices } from '../src/modules/service/service.service';
import { seedRegistry } from '../src/modules/specialty/specialty.seed';
import { NEW_CLINIC_FREE_FOLLOW_UPS, NEW_CLINIC_SERVICES_NEED_DIAGNOSIS } from '../src/modules/organization/organization.constants';
import redis from '../src/config/redis';

/**
 * Bootstrap seed — safe to run repeatedly (every step is an upsert).
 * Creates the first organisation, its main branch, the permission catalogue, the six system roles
 * (spec §6 rule 1 / §20) and one owner account.
 */
const ORG_NAME = 'Main Clinic HQ';
const BRANCH_CODE = 'RUH-01';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@clinic.com';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'password123';

type UserCreate = Parameters<typeof bypassPrisma.user.create>[0]['data'];

/**
 * 035: a staff row is created through the `users_identity_fill` trigger, which inserts the person (unique lower(email))
 * BEFORE the row's own conflict check — so Prisma's native `INSERT … ON CONFLICT` upsert fails on a second run. Look the
 * membership up first, then update or create.
 */
const upsertStaff = async (organization_id: string, email: string, update: Record<string, unknown>, create: UserCreate) => {
  const existing = await bypassPrisma.user.findUnique({ where: { organization_id_email: { organization_id, email } } });
  return existing ? bypassPrisma.user.update({ where: { id: existing.id }, data: update }) : bypassPrisma.user.create({ data: create });
};

async function main() {
  const existingOrg = await bypassPrisma.organization.findFirst({ where: { name: ORG_NAME } });
  const org = existingOrg
    ? await bypassPrisma.organization.update({
        where: { id: existingOrg.id },
        data: { email: 'admin@clinic.com', phone: '+966500000000' },
      })
    : await bypassPrisma.organization.create({
        // 052 (MVP v1.50 §5): a new clinic starts with one free follow-up per consultation (an existing one keeps its choice).
        // #250: `currency` and `country` have no database default on purpose (a row without one is a data problem, not
        // riyals), so the seed states them: this is the Riyadh clinic.
        data: {
          name: ORG_NAME,
          email: 'admin@clinic.com',
          phone: '+966500000000',
          currency: 'SAR',
          country: 'SA',
          free_follow_ups: NEW_CLINIC_FREE_FOLLOW_UPS,
          services_need_diagnosis: NEW_CLINIC_SERVICES_NEED_DIAGNOSIS,
        },
      });

  const existingBranch = await bypassPrisma.branch.findFirst({ where: { organization_id: org.id, code: BRANCH_CODE } });
  const branch = existingBranch
    ? existingBranch
    : await bypassPrisma.branch.create({
        data: { organization_id: org.id, name: 'Riyadh Branch', code: BRANCH_CODE, is_main: true, country: 'SA' },
      });

  // 028: the starter registry, and Dentistry for the seeded clinic (the migration only covers clinics that existed then).
  await seedRegistry();
  const dentistry = await bypassPrisma.specialty.findUnique({ where: { slug: 'dentistry' }, select: { id: true } });
  if (dentistry && (await bypassPrisma.organizationSpecialty.count({ where: { organization_id: org.id } })) === 0) {
    await bypassPrisma.organizationSpecialty.create({ data: { organization_id: org.id, specialty_id: dentistry.id, is_primary: true } });
  }

  const communication = await runAsOrganization(org.id, async () => {
    await syncCatalogue();
    await provisionDefaultRoles(org.id);
    await seedOrganization(org.id);
    // 040 (MVP v1.36 §3 S8): the bilingual starter suggestions — insert-only.
    await seedTextSuggestions(org.id);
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
  const ownerRole = await bypassPrisma.role.findUniqueOrThrow({
    where: { organization_id_slug: { organization_id: org.id, slug: 'owner' } },
  });
  const ownerUser = await upsertStaff(org.id, ADMIN_EMAIL, { status: 'active' }, {
    organization_id: org.id,
    branch_id: branch.id,
    first_name: 'Admin',
    last_name: 'Owner',
    email: ADMIN_EMAIL,
    password_hash: defaultPasswordHash,
  });
  await bypassPrisma.userRole.upsert({
    where: { user_id_role_id: { user_id: ownerUser.id, role_id: ownerRole.id } },
    update: {},
    create: { user_id: ownerUser.id, role_id: ownerRole.id },
  });

  // Seed specified counts per role (1 Admin, 2 Doctors, 2 for each other role)
  let createdUsersCount = 1; // starting with owner
  for (const item of rolesList) {
    const roleRecord = await bypassPrisma.role.findUniqueOrThrow({
      where: { organization_id_slug: { organization_id: org.id, slug: item.slug } },
    });

    for (let i = 1; i <= item.count; i++) {
      const email = `${item.slug}${i === 1 && item.count === 1 ? '' : i}@clinic.com`;
      const firstName = item.title;
      const lastName = `User ${i}`;

      // Reception walk (US-REC-03/04): seeded doctors are bookable — without the provider flag the booking and walk-in
      // doctor lists were empty. An existing seeded doctor is repaired on the next run.
      const isProvider = item.slug === 'doctor';
      const seededUser = await upsertStaff(org.id, email, { status: 'active', ...(isProvider ? { is_provider: true } : {}) }, {
        organization_id: org.id,
        branch_id: branch.id,
        first_name: firstName,
        last_name: lastName,
        email,
        password_hash: defaultPasswordHash,
        is_provider: isProvider,
      });

      await bypassPrisma.userRole.upsert({
        where: { user_id_role_id: { user_id: seededUser.id, role_id: roleRecord.id } },
        update: {},
        create: { user_id: seededUser.id, role_id: roleRecord.id },
      });

      createdUsersCount++;
    }
  }

  // Spec §9 research R9: default dental catalogue so procedures have something to pick from before billing
  const servicesAdded = await runAsOrganization(org.id, () => seedBranchServices(branch.id, org.id));

  const roles = await bypassPrisma.role.count({ where: { organization_id: org.id, is_system: true } });
  const permissions = await bypassPrisma.permission.count();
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
    await bypassPrisma.$disconnect();
    redis.disconnect();
    // The imported services open queue connections, so the process would never end on its own.
    setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
  });
