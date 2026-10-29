import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Express } from 'express';
import { prisma } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import * as specialtyService from '../../src/modules/specialty/specialty.service';
// The dental drug list registers itself with the specialty seeders (as when the API loads its routes).
import '../../src/modules/drug-catalog/drug-catalog.seed';

/**
 * 053 (MVP v1.51 §28): a dental clinic with its starter drug list, staff of every role (the Doctor a provider with a licence,
 * a second Doctor without one), a patient and an open visit of the Doctor.
 */
export interface RxContext extends SeededContext {
  ownerToken: string;
  adminToken: string;
  doctorToken: string;
  doctorUserId: string;
  unlicensedToken: string;
  unlicensedUserId: string;
  assistantToken: string;
  receptionistToken: string;
  accountantToken: string;
  patientId: string;
}

const createUser = async (app: Express, ctx: SeededContext, slug: keyof SeededContext['roles'], tag: string, extra: { is_provider?: boolean; license_number?: string | null } = {}) => {
  const email = `${slug}-${tag}@rx.test`;
  const user = await prisma.user.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      email,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: slug,
      last_name: 'User',
      is_provider: extra.is_provider ?? false,
      license_number: extra.license_number ?? null,
      specialty: extra.is_provider ? 'General dentistry' : null,
      user_roles: { create: [{ role_id: ctx.roles[slug] }] },
    },
  });
  return { userId: user.id, token: await loginAs(app, email) };
};

export const seedRxContext = async (app: Express, tag = 'rx'): Promise<RxContext> => {
  const ctx = await seedOrgBranchAdmin();
  // The test database gives every organisation Dentistry (setup/db.ts): its seeders insert the starter drug list (RX13).
  await specialtyService.seedHeldSpecialties(ctx.organizationId);
  const ownerToken = await loginAs(app);
  const patient = await prisma.patient.create({
    data: {
      branch_id: ctx.branchId, patient_number: `P-${tag.toUpperCase()}-1`, first_name: 'Rx', last_name: 'Patient', phone: '+966500004001',
      date_of_birth: new Date('1990-05-01T00:00:00.000Z'), gender: 'female', preferred_language: 'ar',
    },
  });
  const admin = await createUser(app, ctx, 'admin', tag);
  const doctor = await createUser(app, ctx, 'doctor', tag, { is_provider: true, license_number: 'SCFHS-12345' });
  const unlicensed = await createUser(app, ctx, 'doctor', `${tag}-nolicence`, { is_provider: true, license_number: null });
  const assistant = await createUser(app, ctx, 'assistant', tag);
  const receptionist = await createUser(app, ctx, 'receptionist', tag);
  const accountant = await createUser(app, ctx, 'accountant', tag);
  return {
    ...ctx,
    ownerToken,
    adminToken: admin.token,
    doctorToken: doctor.token,
    doctorUserId: doctor.userId,
    unlicensedToken: unlicensed.token,
    unlicensedUserId: unlicensed.userId,
    assistantToken: assistant.token,
    receptionistToken: receptionist.token,
    accountantToken: accountant.token,
    patientId: patient.id,
  };
};

/** A visit of the patient (direct insert — the visit flow is tested elsewhere): open by default, the Doctor its provider. */
export const createVisit = (
  ctx: RxContext,
  over: {
    provider_id?: string; status?: 'in_progress' | 'completed' | 'cancelled'; end_time?: Date | null; patient_id?: string; branch_id?: string;
    /** Phase 1b: the visit of an appointment (the Today board's card), and its day (`YYYY-MM-DD`, the clinic's today by default). */
    appointment_id?: string; encounter_date?: string;
  } = {},
) =>
  prisma.encounter.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: over.branch_id ?? ctx.branchId,
      patient_id: over.patient_id ?? ctx.patientId,
      provider_id: over.provider_id ?? ctx.doctorUserId,
      created_by: over.provider_id ?? ctx.doctorUserId,
      appointment_id: over.appointment_id ?? null,
      encounter_number: `E-${Math.random().toString(36).slice(2, 10)}`,
      // The clinic's calendar day (a UTC `new Date()` is the next clinic day after 21:00 UTC in Riyadh).
      encounter_date: new Date(`${over.encounter_date ?? today()}T00:00:00.000Z`),
      status: over.status ?? 'in_progress',
      end_time: over.end_time ?? (over.status === 'completed' ? new Date() : null),
    },
  });

/** A finding of the visit (a diagnosis unless `kind` says otherwise). */
export const addDiagnosis = (
  organizationId: string,
  encounterId: string,
  patientId: string,
  over: Partial<{ kind: 'diagnosis' | 'symptom'; code: string; name: string; name_ar: string; type: 'primary' | 'secondary'; certainty: 'confirmed' | 'provisional' }> = {},
) =>
  prisma.diagnosis.create({
    data: {
      organization_id: organizationId,
      encounter_id: encounterId,
      patient_id: patientId,
      kind: over.kind ?? 'diagnosis',
      code: over.code ?? 'K04.7',
      name: over.name ?? 'Periapical abscess without sinus',
      name_ar: over.name_ar ?? 'خراج ذروي بدون ناسور',
      type: (over.kind ?? 'diagnosis') === 'diagnosis' ? (over.type ?? 'primary') : null,
      certainty: (over.kind ?? 'diagnosis') === 'diagnosis' ? (over.certainty ?? 'confirmed') : null,
    },
  });

/** A seeded drug of the clinic's list by its seed key (e.g. `dental:amoxicillin-500-capsule`). */
export const drugOf = async (organizationId: string, slug: string) =>
  prisma.drugCatalogItem.findFirstOrThrow({ where: { organization_id: organizationId, seed_key: `dental:${slug}` } });

export const API = '/api/v1';

export const createDraft = (app: Express, token: string, encounterId: string, body: Record<string, unknown> = {}) =>
  request(app).post(`${API}/encounters/${encounterId}/prescriptions`).set(bearer(token)).send(body);

export const issue = (app: Express, token: string, id: string, body: Record<string, unknown> = {}) =>
  request(app).post(`${API}/prescriptions/${id}/issue`).set(bearer(token)).send({ acknowledged: [], ...body });

/** A draft with one catalogue drug (its defaults), made by the Doctor in a new open visit. */
export const draftWith = async (app: Express, ctx: RxContext, slug = 'amoxicillin-500-capsule', body: Record<string, unknown> = {}) => {
  const visit = await createVisit(ctx);
  const drug = await drugOf(ctx.organizationId, slug);
  const res = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drug.id }], ...body });
  if (res.status !== 201) throw new Error(`draftWith failed (${res.status}): ${JSON.stringify(res.body)}`);
  return { visit, drug, draft: res.body.data as { id: string; updated_at: string; warnings: { key: string; severity: string }[]; items: Record<string, unknown>[] } };
};

/** The clinic's calendar day (organisations default to Asia/Riyadh). */
const clinicDay = (instant: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
export const today = () => clinicDay(new Date());

/**
 * Ends the shared patient's running courses (an earlier case's issued prescriptions), so a case issues without the RX9
 * duplicate-course warning that a second course of the same class correctly raises.
 */
export const endRunningCourses = (ctx: RxContext) =>
  prisma.prescription.updateMany({ where: { organization_id: ctx.organizationId, patient_id: ctx.patientId, status: 'issued' }, data: { status: 'cancelled', cancelled_at: new Date(), cancel_reason: 'test: course ended' } });

/** `YYYY-MM-DD` plus `days` calendar days. */
export const dayPlus = (day: string, days: number) => {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

// ---- phase 1b ---------------------------------------------------------------------------------------------------------

/** A draft of several catalogue drugs (their defaults) in a new open visit of the Doctor, issued; answers the issued prescription. */
export const issuedWith = async (app: Express, ctx: RxContext, slugs: string[] = ['amoxicillin-500-capsule'], visitOver: Parameters<typeof createVisit>[1] = {}) => {
  const visit = await createVisit(ctx, visitOver);
  const items = await Promise.all(slugs.map(async (slug) => ({ drug_catalog_item_id: (await drugOf(ctx.organizationId, slug)).id })));
  const created = await createDraft(app, ctx.doctorToken, visit.id, { items });
  if (created.status !== 201) throw new Error(`issuedWith draft failed (${created.status}): ${JSON.stringify(created.body)}`);
  const acknowledged = (created.body.data.warnings as { key: string; severity: string }[]).filter((w) => w.severity === 'high').map((w) => w.key);
  const res = await issue(app, ctx.doctorToken, created.body.data.id, { acknowledged });
  if (res.status !== 200) throw new Error(`issuedWith issue failed (${res.status}): ${JSON.stringify(res.body)}`);
  return { visit, prescription: res.body.data as { id: string; number: string; verification_code: string; items: { generic_name: string }[]; encounter_id: string } };
};

let appointmentSeq = 0;

/** An appointment of the patient today with the Doctor (direct insert) — a Today board card. */
export const createAppointment = (ctx: RxContext, over: { status?: 'in_progress' | 'completed' | 'checked_in'; date?: string; patient_id?: string } = {}) => {
  appointmentSeq += 1;
  const status = over.status ?? 'completed';
  return prisma.appointment.create({
    data: {
      branch_id: ctx.branchId,
      patient_id: over.patient_id ?? ctx.patientId,
      provider_id: ctx.doctorUserId,
      appointment_number: `APT-RX-${Date.now()}-${appointmentSeq}`,
      date: new Date(`${over.date ?? today()}T00:00:00.000Z`),
      start_time: '09:00',
      end_time: '09:30',
      duration: 30,
      status,
      check_in_time: new Date(),
      created_by: ctx.userId,
    },
  });
};

/** RX14: the patient's intake weight, recorded `daysAgo` days ago (020 — the latest weight is what dosing reads). */
export const recordWeight = async (ctx: RxContext, kg: number, daysAgo = 0, patientId = ctx.patientId) => {
  const visit = await createVisit(ctx, { patient_id: patientId });
  const row = await prisma.visitIntake.create({
    data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patientId, encounter_id: visit.id, weight: kg, recorded_by: ctx.doctorUserId },
  });
  const at = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  await prisma.$executeRaw`UPDATE "visit_intakes" SET "updated_at" = ${at}, "created_at" = ${at} WHERE "id" = ${row.id}::uuid`;
  return row;
};

/** A patient of the clinic born `ageYears` years ago (a child under 12 is dosed by weight, RX14). */
export const childPatient = (ctx: RxContext, tag: string, ageYears: number, over: Record<string, unknown> = {}) =>
  prisma.patient.create({
    data: {
      branch_id: ctx.branchId, patient_number: `P-CHILD-${tag}`, first_name: tag, last_name: 'Child', phone: '+966500004099', gender: 'male',
      date_of_birth: new Date(`${dayPlus(today(), -Math.round(ageYears * 365.25) - 10)}T00:00:00.000Z`), allergy_status: 'none_known', ...over,
    },
  });
