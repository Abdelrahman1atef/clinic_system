import request from 'supertest';
import type { Express } from 'express';
import type { $Enums } from '@prisma/client';
import { prisma } from '../setup/db';
import { bearer } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { dayFromToday, today, type IntakeContext } from '../intake/fixtures';

export { createAppointment, dayFromToday, seedIntakeContext, today, type IntakeContext } from '../intake/fixtures';

let visitCounter = 0;

export interface VisitOptions {
  patientId?: string;
  providerId?: string;
  status?: $Enums.EncounterStatus;
  /** `false` = no follow-up requested. */
  followUp?: boolean;
  /** `YYYY-MM-DD`, or `null` for a follow-up without a date. */
  followUpDate?: string | null;
  followUpNotes?: string | null;
  /** `YYYY-MM-DD` of the visit; 30 days ago by default. */
  visitDate?: string;
}

/** A visit written straight to the database: completed with a follow-up requested, unless told otherwise. */
export const createVisit = async (ctx: IntakeContext, options: VisitOptions = {}) => {
  visitCounter += 1;
  const visitDate = options.visitDate ?? dayFromToday(-30);
  return prisma.encounter.create({
    data: {
      branch_id: ctx.branchId,
      patient_id: options.patientId ?? ctx.patientId,
      provider_id: options.providerId ?? ctx.doctorId,
      created_by: ctx.userId,
      encounter_number: `ENC-FU-${Date.now()}-${visitCounter}`,
      encounter_date: parseDate(visitDate),
      // Later-created fixtures of the same day start later, so "a later visit" is deterministic.
      start_time: new Date(parseDate(visitDate).getTime() + 9 * 3600_000 + visitCounter * 1000),
      status: options.status ?? 'completed',
      chief_complaint: 'Toothache (clinical: must never reach the follow-up list)',
      clinical_notes: 'Deep caries on 36 (clinical: must never reach the follow-up list)',
      follow_up_needed: options.followUp ?? true,
      follow_up_date: options.followUpDate === undefined ? parseDate(dayFromToday(7)) : options.followUpDate === null ? null : parseDate(options.followUpDate),
      follow_up_notes: options.followUpNotes === undefined ? 'Review the filling' : options.followUpNotes,
    },
  });
};

/** Empties visits and appointments so each scenario starts from an empty list. */
export const clearVisits = async () => {
  await prisma.visitIntake.deleteMany();
  await prisma.encounter.deleteMany();
  await prisma.appointment.deleteMany();
};

export interface Row {
  kind: string;
  id: string;
  follow_up_date: string | null;
  follow_up_notes: string | null;
  overdue: boolean;
  patient: { id: string; patient_number: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null; phone: string };
  provider: { id: string; first_name: string; last_name: string };
  booking: { appointment_id: string; date: string; start_time: string } | null;
}

export const listFollowUps = (app: Express, token: string, query = '') => request(app).get(`/api/v1/follow-ups${query}`).set(bearer(token));

export const rowsOf = async (app: Express, token: string, query = ''): Promise<Row[]> => {
  const res = await listFollowUps(app, token, query);
  if (res.status !== 200) throw new Error(`GET /follow-ups${query} answered ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data.items as Row[];
};

/** `YYYY-MM-DD` the given number of months before today (same day of the month). */
export const monthsAgo = (months: number): string => {
  const d = parseDate(today());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
};
