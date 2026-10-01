import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Express } from 'express';
import type { $Enums } from '@prisma/client';
import { prisma } from '../setup/db';
import { ADMIN_PASSWORD, bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import type { SystemRoleSlug } from '../../src/config/permissions';
import { addDays, fromMinutes, nowInZone, parseDate, toMinutes } from '../../src/shared/time';

/** The organisation's calendar day and minute (the seeded organisation keeps the default time zone). */
export const clinicNow = () => nowInZone('Asia/Riyadh');
export const today = () => clinicNow().date;
export const dayFromToday = (days: number) => addDays(today(), days);

export interface CycleUser {
  id: string;
  token: string;
}

export interface CycleContext extends SeededContext {
  ownerToken: string;
  doctor: CycleUser;
  otherDoctor: CycleUser;
  receptionist: CycleUser;
  accountant: CycleUser;
  patientId: string;
  otherPatientId: string;
}

const createUser = async (app: Express, ctx: SeededContext, label: string, slug: SystemRoleSlug, isProvider: boolean): Promise<CycleUser> => {
  const email = `${label}-cycle@test.clinic`;
  const user = await prisma.user.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      email,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: label,
      last_name: 'User',
      first_name_ar: label === 'doctor' ? 'دينا' : null,
      last_name_ar: label === 'doctor' ? 'الطبيبة' : null,
      is_provider: isProvider,
      user_roles: { create: [{ role_id: ctx.roles[slug] }] },
    },
  });
  return { id: user.id, token: await loginAs(app, email) };
};

/** Owner (a provider too), two doctors, a receptionist and an accountant in one branch; two patients. */
export const seedCycleContext = async (app: Express): Promise<CycleContext> => {
  const ctx = await seedOrgBranchAdmin();
  await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
  const ownerToken = await loginAs(app);
  const patient = await prisma.patient.create({
    data: {
      branch_id: ctx.branchId, patient_number: 'P-CYC-1', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي',
      phone: '+966500004001', allergies: ['Penicillin'], chronic_conditions: [], current_medications: ['Metformin'], no_show_count: 3,
    },
  });
  const other = await prisma.patient.create({
    data: { branch_id: ctx.branchId, patient_number: 'P-CYC-2', first_name: 'Omar', last_name: 'Hasan', phone: '+966500004002' },
  });
  return {
    ...ctx,
    ownerToken,
    doctor: await createUser(app, ctx, 'doctor', 'doctor', true),
    otherDoctor: await createUser(app, ctx, 'doctor2', 'doctor', true),
    receptionist: await createUser(app, ctx, 'receptionist', 'receptionist', false),
    accountant: await createUser(app, ctx, 'accountant', 'accountant', false),
    patientId: patient.id,
    otherPatientId: other.id,
  };
};

let appointmentSeq = 0;

export interface AppointmentOptions {
  status?: $Enums.AppointmentStatus;
  /** `YYYY-MM-DD`; the clinic's today by default. */
  date?: string;
  startTime?: string;
  duration?: number;
  patientId?: string;
  providerId?: string;
  branchId?: string;
  roomId?: string | null;
  checkInTime?: Date | null;
  rebookedFrom?: string | null;
}

/** An appointment written straight to the database (no booking rules), for the fixture doctor unless told otherwise. */
export const createAppointment = (ctx: CycleContext, options: AppointmentOptions = {}) => {
  appointmentSeq += 1;
  const start = options.startTime ?? '09:00';
  const duration = options.duration ?? 30;
  const status = options.status ?? 'scheduled';
  return prisma.appointment.create({
    data: {
      branch_id: options.branchId ?? ctx.branchId,
      patient_id: options.patientId ?? ctx.patientId,
      provider_id: options.providerId ?? ctx.doctor.id,
      room_id: options.roomId ?? null,
      appointment_number: `APT-CYC-${Date.now()}-${appointmentSeq}`,
      date: parseDate(options.date ?? today()),
      start_time: start,
      end_time: fromMinutes(Math.min(toMinutes(start) + duration, 23 * 60 + 59)),
      duration,
      status,
      check_in_time: options.checkInTime !== undefined ? options.checkInTime : ['checked_in', 'in_progress', 'completed'].includes(status) ? new Date() : null,
      rebooked_from: options.rebookedFrom ?? null,
      created_by: ctx.userId,
    },
  });
};

/** Starts a visit through the API (the fixture doctor by default). */
export const startVisit = async (app: Express, token: string, body: Record<string, unknown>) => {
  const res = await request(app).post('/api/v1/encounters').set(bearer(token)).send(body);
  if (res.status !== 201) throw new Error(`startVisit failed (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; encounter_number: string; appointment_id: string | null; status: string; warnings?: string[] };
};

export const cancelVisit = (app: Express, token: string, encounterId: string, reason = 'Patient stepped out') =>
  request(app).post(`/api/v1/encounters/${encounterId}/cancel`).set(bearer(token)).send({ reason });

export const getAppointment = (app: Express, token: string, id: string) => request(app).get(`/api/v1/appointments/${id}`).set(bearer(token));
