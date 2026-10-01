import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Express } from 'express';
import { prisma } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';

export interface PerioContext extends SeededContext {
  ownerToken: string;
  adminToken: string;
  doctorToken: string;
  doctorUserId: string;
  assistantToken: string;
  receptionistToken: string;
  patientId: string;
  otherPatientId: string;
  inactivePatientId: string;
}

const createUser = async (app: Express, ctx: SeededContext, slug: keyof SeededContext['roles'], isProvider: boolean) => {
  const email = `${slug}-perio@test.clinic`;
  const user = await prisma.user.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      email,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: slug,
      last_name: 'User',
      is_provider: isProvider,
      user_roles: { create: [{ role_id: ctx.roles[slug] }] },
    },
  });
  return { userId: user.id, token: await loginAs(app, email) };
};

/** Owner (not a provider), admin, doctor (provider), assistant and receptionist, plus three patients. */
export const seedPerioContext = async (app: Express): Promise<PerioContext> => {
  const ctx = await seedOrgBranchAdmin();
  const ownerToken = await loginAs(app);
  const patient = (number: string, phone: string, status: 'active' | 'inactive' = 'active') =>
    prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: number, first_name: number, last_name: 'Patient', phone, status },
    });
  const [main, other, inactive] = await Promise.all([
    patient('P-PERIO-1', '+966500002001'),
    patient('P-PERIO-2', '+966500002002'),
    patient('P-PERIO-3', '+966500002003', 'inactive'),
  ]);
  const admin = await createUser(app, ctx, 'admin', false);
  const doctor = await createUser(app, ctx, 'doctor', true);
  const assistant = await createUser(app, ctx, 'assistant', false);
  const receptionist = await createUser(app, ctx, 'receptionist', false);
  return {
    ...ctx,
    ownerToken,
    adminToken: admin.token,
    doctorToken: doctor.token,
    doctorUserId: doctor.userId,
    assistantToken: assistant.token,
    receptionistToken: receptionist.token,
    patientId: main.id,
    otherPatientId: other.id,
    inactivePatientId: inactive.id,
  };
};

/** Starts an exam as the doctor (a provider, so the examiner defaults to them) and returns the response body data. */
export const startExam = async (app: Express, ctx: PerioContext, patientId = ctx.patientId, body: Record<string, unknown> = {}, token = ctx.doctorToken) => {
  const res = await request(app).post(`/api/v1/patients/${patientId}/perio-exams`).set(bearer(token)).send(body);
  return res;
};

export const saveTooth = (app: Express, token: string, examId: string, tooth: number, body: Record<string, unknown>) =>
  request(app).put(`/api/v1/perio-exams/${examId}/teeth/${tooth}`).set(bearer(token)).send(body);
