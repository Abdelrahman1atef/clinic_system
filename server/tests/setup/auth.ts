import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Express } from 'express';
import { prisma } from './db';

export const ADMIN_EMAIL = 'admin@test.clinic';
export const ADMIN_PASSWORD = 'Password123';

export interface SeededContext {
  organizationId: string;
  branchId: string;
  roleId: string;
  userId: string;
}

/** Creates one organisation, branch, system role and an active admin user. */
export const seedOrgBranchAdmin = async (): Promise<SeededContext> => {
  const organization = await prisma.organization.create({
    data: { name: 'Test Clinic', email: 'org@test.clinic', phone: '+966500000000' },
  });
  const branch = await prisma.branch.create({
    data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true },
  });
  const role = await prisma.role.create({
    data: { organization_id: organization.id, name: 'Super Admin', slug: 'super_admin', is_system: true },
  });
  const user = await prisma.user.create({
    data: {
      organization_id: organization.id,
      branch_id: branch.id,
      email: ADMIN_EMAIL,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Admin',
      last_name: 'User',
    },
  });
  return { organizationId: organization.id, branchId: branch.id, roleId: role.id, userId: user.id };
};

/** Logs in through the real endpoint and returns the bearer token. */
export const loginAs = async (app: Express, email = ADMIN_EMAIL, password = ADMIN_PASSWORD): Promise<string> => {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  if (res.status !== 200) {
    throw new Error(`loginAs failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return res.body.data.token as string;
};

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
