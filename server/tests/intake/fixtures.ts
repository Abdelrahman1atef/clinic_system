import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Express } from 'express';
import type { $Enums } from '@prisma/client';
import { prisma } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { addDays, fromMinutes, nowInZone, parseDate, toMinutes } from '../../src/shared/time';

/** The organisation's calendar day: the seeded organisation keeps the default time zone. */
export const today = () => nowInZone('Asia/Riyadh').date;
export const dayFromToday = (days: number) => addDays(today(), days);

export interface IntakeContext extends SeededContext {
  ownerToken: string;
  doctorToken: string;
  doctorId: string;
  otherDoctorToken: string;
  otherDoctorId: string;
  assistantToken: string;
  assistantId: string;
  receptionistToken: string;
  receptionistId: string;
  accountantToken: string;
  patientId: string;
  otherPatientId: string;
  inactivePatientId: string;
}

const createUser = async (app: Express, ctx: SeededContext, slug: keyof SeededContext['roles'], isProvider: boolean, label: string = slug) => {
  const email = `${label}-intake@test.clinic`;
  const user = await prisma.user.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      email,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: label,
      last_name: 'User',
      is_provider: isProvider,
      user_roles: { create: [{ role_id: ctx.roles[slug] }] },
    },
  });
  return { userId: user.id, token: await loginAs(app, email) };
};

/** Owner, two doctors (providers), an assistant, a receptionist and an accountant in one branch; three patients. */
export const seedIntakeContext = async (app: Express): Promise<IntakeContext> => {
  const ctx = await seedOrgBranchAdmin();
  const ownerToken = await loginAs(app);
  const patient = (number: string, phone: string, status: 'active' | 'inactive' = 'active') =>
    prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: number, first_name: number, last_name: 'Patient', phone, status } });
  const main = await patient('P-INT-1', '+966500003001');
  const other = await patient('P-INT-2', '+966500003002');
  const inactive = await patient('P-INT-3', '+966500003003', 'inactive');
  const doctor = await createUser(app, ctx, 'doctor', true);
  const otherDoctor = await createUser(app, ctx, 'doctor', true, 'doctor2');
  const assistant = await createUser(app, ctx, 'assistant', false);
  const receptionist = await createUser(app, ctx, 'receptionist', false);
  const accountant = await createUser(app, ctx, 'accountant', false);
  return {
    ...ctx,
    ownerToken,
    doctorToken: doctor.token,
    doctorId: doctor.userId,
    otherDoctorToken: otherDoctor.token,
    otherDoctorId: otherDoctor.userId,
    assistantToken: assistant.token,
    assistantId: assistant.userId,
    receptionistToken: receptionist.token,
    receptionistId: receptionist.userId,
    accountantToken: accountant.token,
    patientId: main.id,
    otherPatientId: other.id,
    inactivePatientId: inactive.id,
  };
};

let appointmentCounter = 0;

export interface AppointmentOptions {
  status?: $Enums.AppointmentStatus;
  /** `YYYY-MM-DD`; today by default. */
  date?: string;
  patientId?: string;
  providerId?: string;
  startTime?: string;
}

/** An appointment written straight to the database (no booking rules), for the fixture doctor unless told otherwise. */
export const createAppointment = async (ctx: IntakeContext, options: AppointmentOptions = {}) => {
  appointmentCounter += 1;
  const start = options.startTime ?? '09:00';
  const end = fromMinutes(toMinutes(start) + 30);
  return prisma.appointment.create({
    data: {
      branch_id: ctx.branchId,
      patient_id: options.patientId ?? ctx.patientId,
      provider_id: options.providerId ?? ctx.doctorId,
      appointment_number: `APT-INT-${Date.now()}-${appointmentCounter}`,
      date: parseDate(options.date ?? today()),
      start_time: start,
      end_time: end,
      duration: 30,
      status: options.status ?? 'checked_in',
      created_by: ctx.userId,
    },
  });
};

/** Starts a visit through the API (the doctor by default), from an appointment or as a walk-in visit. */
export const startVisit = async (
  app: Express,
  ctx: IntakeContext,
  body: { appointment_id?: string; patient_id?: string; chief_complaint?: string },
  token = ctx.doctorToken
) => {
  const res = await request(app).post('/api/v1/encounters').set(bearer(token)).send(body);
  if (res.status !== 201) throw new Error(`startVisit failed (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; appointment_id: string | null; status: string };
};

export const FULL_INTAKE = {
  systolic: 120, diastolic: 80, pulse: 72, respiratory_rate: 16, temperature: 36.8, oxygen_saturation: 98,
  blood_glucose: 110, glucose_timing: 'fasting', weight: 74.5, height: 172, notes: 'Calm, no complaints',
} as const;

export const appointmentIntakeUrl = (appointmentId: string) => `/api/v1/appointments/${appointmentId}/intake`;
export const encounterIntakeUrl = (encounterId: string) => `/api/v1/encounters/${encounterId}/intake`;

export const putAppointmentIntake = (app: Express, token: string, appointmentId: string, body: Record<string, unknown>) =>
  request(app).put(appointmentIntakeUrl(appointmentId)).set(bearer(token)).send(body);
export const getAppointmentIntake = (app: Express, token: string, appointmentId: string) =>
  request(app).get(appointmentIntakeUrl(appointmentId)).set(bearer(token));
export const putEncounterIntake = (app: Express, token: string, encounterId: string, body: Record<string, unknown>) =>
  request(app).put(encounterIntakeUrl(encounterId)).set(bearer(token)).send(body);
export const getEncounterIntake = (app: Express, token: string, encounterId: string) =>
  request(app).get(encounterIntakeUrl(encounterId)).set(bearer(token));
