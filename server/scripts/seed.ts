import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('--- Seeding Database ---');
  
  // 1. Create Organization
  const org = await prisma.organization.create({
    data: {
      name: 'Main Clinic HQ',
      email: 'admin@clinic.com',
      phone: '+966500000000',
    }
  });
  console.log(`✅ Organization created: ${org.id}`);

  // 2. Create Branch
  const branch = await prisma.branch.create({
    data: {
      organization_id: org.id,
      name: 'Riyadh Branch',
      code: 'RUH-01',
      is_main: true,
      country: 'SA'
    }
  });
  console.log(`✅ Branch created: ${branch.id}`);

  // 3. Create Admin Role
  const role = await prisma.role.create({
    data: {
      organization_id: org.id,
      name: 'Super Admin',
      slug: 'super_admin',
      is_system: true,
    }
  });
  console.log(`✅ Role created: ${role.id}`);

  // 4. Create User
  const password_hash = await bcrypt.hash('password123', 10);
  const user = await prisma.user.create({
    data: {
      organization_id: org.id,
      branch_id: branch.id,
      first_name: 'Admin',
      last_name: 'User',
      email: 'admin@clinic.com',
      password_hash,
    }
  });
  console.log(`✅ Admin User created: ${user.email} (password: password123)`);

}

main()
  .catch(e => console.error(e))
  .finally(async () => {
    await prisma.$disconnect();
  });
