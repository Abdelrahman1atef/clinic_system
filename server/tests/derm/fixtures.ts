import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Express } from 'express';
import { prisma } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import * as specialtyService from '../../src/modules/specialty/specialty.service';
// The dermatology seeder registers itself with its module (as when the API loads its routes).
import '../../src/modules/derm/derm.seed';

/** 038 (MVP v1.34 §27): a clinic holding Dermatology (beta), its staff of every role and two patients. */
export interface DermContext extends SeededContext {
  ownerToken: string;
  adminToken: string;
  doctorToken: string;
  doctorUserId: string;
  assistantToken: string;
  assistantUserId: string;
  receptionistToken: string;
  receptionistUserId: string;
  accountantToken: string;
  patientId: string;
  otherPatientId: string;
}

export const DERMATOLOGY_ID = '00000000-0000-4000-8000-0000000000d2';

/** The registry row the deploy moves to beta (the test database's reference rows only hold Dentistry). */
export const ensureDermatologyRow = () =>
  prisma.specialty.upsert({
    where: { slug: 'dermatology' },
    create: { id: DERMATOLOGY_ID, slug: 'dermatology', name: 'Dermatology', name_ar: 'الأمراض الجلدية', status: 'beta', module_keys: ['derm.chart'] },
    update: { status: 'beta', module_keys: ['derm.chart'] },
  });

/** Gives an organisation the Dermatology specialty next to the Dentistry it already holds (not primary). */
export const giveDermatology = async (organizationId: string) => {
  const specialty = await ensureDermatologyRow();
  await prisma.organizationSpecialty.upsert({
    where: { organization_id_specialty_id: { organization_id: organizationId, specialty_id: specialty.id } },
    create: { organization_id: organizationId, specialty_id: specialty.id, is_primary: false },
    update: {},
  });
  await entitlementService.bust(organizationId);
  // As after the console's assignment (DM3): the dermatology catalogue and starter services, once.
  await specialtyService.seedHeldSpecialties(organizationId);
};

const createUser = async (app: Express, ctx: SeededContext, slug: keyof SeededContext['roles'], isProvider: boolean, tag: string) => {
  const email = `${slug}-${tag}@test.clinic`;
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

export const seedDermContext = async (app: Express, tag = 'derm'): Promise<DermContext> => {
  const ctx = await seedOrgBranchAdmin();
  await giveDermatology(ctx.organizationId);
  const ownerToken = await loginAs(app);
  const patient = (number: string, phone: string) =>
    prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: number, first_name: number, last_name: 'Patient', phone } });
  const [main, other] = await Promise.all([patient('P-DERM-1', '+966500003001'), patient('P-DERM-2', '+966500003002')]);
  const admin = await createUser(app, ctx, 'admin', false, tag);
  const doctor = await createUser(app, ctx, 'doctor', true, tag);
  const assistant = await createUser(app, ctx, 'assistant', false, tag);
  const receptionist = await createUser(app, ctx, 'receptionist', false, tag);
  const accountant = await createUser(app, ctx, 'accountant', false, tag);
  return {
    ...ctx,
    ownerToken,
    adminToken: admin.token,
    doctorToken: doctor.token,
    doctorUserId: doctor.userId,
    assistantToken: assistant.token,
    assistantUserId: assistant.userId,
    receptionistToken: receptionist.token,
    receptionistUserId: receptionist.userId,
    accountantToken: accountant.token,
    patientId: main.id,
    otherPatientId: other.id,
  };
};

/** A lesion on the back of the trunk, through the API. */
export const LESION = { body_site: 'trunk', side: 'left', view: 'back', pos_x: 0.42, pos_y: 0.37, lesion_type: 'naevus', size_mm: 4, colour: 'brown' };

export const createLesion = (app: Express, token: string, patientId: string, body: Record<string, unknown> = {}) =>
  request(app).post(`/api/v1/patients/${patientId}/lesions`).set(bearer(token)).send({ ...LESION, ...body });

/** An in-progress visit of the patient with the doctor as provider (direct insert — the visit flow is tested elsewhere). */
export const createEncounter = async (ctx: DermContext, patientId = ctx.patientId, status: 'in_progress' | 'cancelled' = 'in_progress') =>
  prisma.encounter.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      patient_id: patientId,
      provider_id: ctx.doctorUserId,
      created_by: ctx.doctorUserId,
      encounter_number: `E-${Math.random().toString(36).slice(2, 10)}`,
      encounter_date: new Date(),
      status,
    },
  });

/** A visit procedure (direct insert), optionally cancelled. */
export const createProcedure = async (ctx: DermContext, encounterId: string, patientId = ctx.patientId, status: 'completed' | 'cancelled' = 'completed') =>
  prisma.procedure.create({
    data: {
      organization_id: ctx.organizationId,
      encounter_id: encounterId,
      patient_id: patientId,
      provider_id: ctx.doctorUserId,
      name: 'Laser skin session',
      unit_price: 0,
      total_price: 0,
      status,
      performed_at: new Date(),
    },
  });

/** A one-pixel PNG (the documents module checks the bytes, not the name). */
export const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' + '1f15c4890000000d49444154789c63f8cfc0f01f0005000201' + '5d1a9b3e0000000049454e44ae426082',
  'hex',
);

export const uploadPhoto = (app: Express, token: string, lesionId: string, fields: Record<string, string> = {}, file: Buffer = PNG, name = 'lesion.png') => {
  let req = request(app).post(`/api/v1/derm-lesions/${lesionId}/photos`).set(bearer(token));
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  return req.attach('file', file, name);
};

/** The clinic's calendar day (organisations default to Asia/Riyadh) — the server compares dates in that zone. */
const clinicDay = (instant: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
export const today = () => clinicDay(new Date());
export const daysAgo = (n: number) => clinicDay(new Date(Date.now() - n * 86_400_000));
