import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Bootstrap seed — safe to run repeatedly (every step is an upsert).
 * This is the only supported way to create the first organisation while
 * POST /api/v1/organizations stays disabled (feature 001, clarification Q2).
 */
const prisma = new PrismaClient();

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

  const existingRole = await prisma.role.findFirst({ where: { organization_id: org.id, slug: 'super_admin' } });
  const role = existingRole
    ? existingRole
    : await prisma.role.create({
        data: { organization_id: org.id, name: 'Super Admin', slug: 'super_admin', is_system: true },
      });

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

  console.log(
    `Seed complete: org=${org.name} (${existingOrg ? 'existing' : 'created'}), branch=${branch.code}, ` +
      `role=${role.slug}, admin=${user.email}${existingOrg ? '' : ` (password: ${ADMIN_PASSWORD})`}`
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
