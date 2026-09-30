import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import type { DentalProcedureKind } from '@prisma/client';

dotenv.config();

// Imported after dotenv so the shared Prisma client and env validation see the .env values.
import prisma from '../src/config/db';
import { provisionDefaultRoles, syncCatalogue } from '../src/modules/permission/permission.service';
import { seedOrganization } from '../src/modules/clinical-catalog/clinical-catalog.service';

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

  // Spec §9 research R9: default dental catalogue so procedures have something to pick from before 016 (billing);
  // 010 amendment B (R29): each dental service carries the kind that pre-fills procedures.
  const DEFAULT_SERVICES: { name: string; duration: number; price: number; dental_kind?: DentalProcedureKind }[] = [
    { name: 'Consultation', duration: 20, price: 100 },
    { name: 'Dental cleaning (scaling)', duration: 30, price: 200, dental_kind: 'scaling' },
    { name: 'Composite filling', duration: 45, price: 350, dental_kind: 'filling' },
    { name: 'Root canal treatment (anterior)', duration: 60, price: 900, dental_kind: 'root_canal' },
    { name: 'Root canal treatment (molar)', duration: 90, price: 1200, dental_kind: 'root_canal' },
    { name: 'Tooth extraction (simple)', duration: 30, price: 250, dental_kind: 'extraction' },
    { name: 'Surgical extraction', duration: 60, price: 600, dental_kind: 'extraction' },
    { name: 'Periapical X-ray', duration: 10, price: 80 },
    { name: 'Porcelain crown', duration: 90, price: 1500, dental_kind: 'crown' },
    { name: 'Bridge unit', duration: 90, price: 1400, dental_kind: 'bridge_abutment' },
    { name: 'Dental implant', duration: 120, price: 5000, dental_kind: 'implant' },
    { name: 'Fissure sealant', duration: 15, price: 150, dental_kind: 'sealant' },
  ];
  for (const svc of DEFAULT_SERVICES) {
    const existing = await prisma.service.findFirst({ where: { branch_id: branch.id, name: svc.name } });
    if (!existing) {
      await prisma.service.create({ data: { branch_id: branch.id, ...svc } });
    } else if (svc.dental_kind && !existing.dental_kind) {
      await prisma.service.update({ where: { id: existing.id }, data: { dental_kind: svc.dental_kind } });
    }
  }

  const roles = await prisma.role.count({ where: { organization_id: org.id, is_system: true } });
  const permissions = await prisma.permission.count();
  console.log(
    `Seed complete: org=${org.name} (${existingOrg ? 'existing' : 'created'}), branch=${branch.code}, ` +
      `permissions=${permissions}, system roles=${roles}, owner=${user.email}${existingOrg ? '' : ` (password: ${ADMIN_PASSWORD})`}`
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
