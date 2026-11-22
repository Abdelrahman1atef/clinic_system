import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Express } from 'express';
import type { $Enums } from '@prisma/client';
import { prisma } from '../setup/db';
import { bearer } from '../setup/auth';
import { invalidateDashboard } from '../../src/shared/cache';
import { reportClock } from '../../src/modules/report/report.constants';
import { fromMinutes, nowInZone, parseDate, startOfDayInZone, toMinutes } from '../../src/shared/time';

/**
 * 025 (MVP v1.20 §15 *Reporting Amendment*): shared helpers of the reports suites — the organisation's clock (every
 * "today" and day boundary is the organisation's, never the machine's), patients, and the billing writes the reports
 * read (manual invoices, payments, refunds, credit notes, insurer payments), each placed on an exact local day.
 */

/** The seeded organisations keep the default time zone. */
export const TIMEZONE = 'Asia/Riyadh';

/** The instant of a wall-clock time (`HH:mm`) on a day in the organisation's time zone. */
export const localInstant = (day: string, time = '00:00'): Date =>
  new Date(startOfDayInZone(day, TIMEZONE).getTime() + toMinutes(time) * 60_000);

/** Fixes the reports' "now" — and so their "today" — at a local time of a day (`reportClock`, T008). */
export const fixClock = (day: string, time = '10:00') => {
  reportClock.now = () => localInstant(day, time);
};

/** Back to the real clock (call in `afterAll`). */
export const realClock = () => {
  reportClock.now = () => new Date();
};

let patientSeq = 0;

export interface PatientOptions {
  branchId: string;
  /** The registration instant; long ago by default, so the patient is no registration of the period. */
  registered?: Date;
  referralSource?: 'walk_in' | 'social_media' | 'referral' | 'insurance' | 'advertising' | 'other' | null;
  firstName?: string;
  lastName?: string;
  /** The stored no-show counter (§8 rule 6; the no-show report's *Repeated no-shows*). */
  noShowCount?: number;
  status?: 'active' | 'inactive';
}

/** A patient written straight to the database (gender and date of birth included, as a registration would). */
export const newPatient = async (options: PatientOptions) => {
  patientSeq += 1;
  return prisma.patient.create({
    data: {
      branch_id: options.branchId,
      patient_number: `P-RPT-${String(patientSeq).padStart(4, '0')}`,
      first_name: options.firstName ?? 'Report',
      last_name: options.lastName ?? `Patient${patientSeq}`,
      phone: `+9665007${String(patientSeq).padStart(5, '0')}`,
      gender: patientSeq % 2 ? 'female' : 'male',
      date_of_birth: parseDate('1990-01-01'),
      referral_source: options.referralSource ?? null,
      registration_date: options.registered ?? localInstant('2025-01-15', '09:00'),
      no_show_count: options.noShowCount ?? 0,
      status: options.status ?? 'active',
    },
  });
};

export interface LineInput {
  description?: string;
  unit_price: number | string;
  quantity?: number;
  service_id?: string;
  line_kind?: 'consultation' | 'procedure' | 'medication' | 'other';
}

/** A request helper bound to the app (`/api/v1/…`). */
export const http = (app: Express) => ({
  get: (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token)),
  post: (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body),
  put: (token: string, url: string, body: Record<string, unknown> = {}) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body),
});

const expectStatus = (res: request.Response, status: number, what: string) => {
  if (res.status !== status) throw new Error(`${what} failed (${res.status}): ${JSON.stringify(res.body)}`);
  return res;
};

/** Places an issued invoice on a local day and time (its issue instant and invoice date). */
export const setIssuedAt = (invoiceId: string, day: string, time = '10:00') =>
  prisma.invoice.update({ where: { id: invoiceId }, data: { issued_at: localInstant(day, time), invoice_date: parseDate(day) } });

/**
 * The billing writes of the reports suites, through the real API as `token` (an accountant or the owner). Each takes an
 * optional local `day` that moves the row onto it afterwards (the API dates refunds and credit notes "now").
 */
export const billingWrites = (app: Express, token: string) => {
  const api = http(app);
  return {
    /** A manual draft for the patient's lines. */
    async draft(patientId: string, items: LineInput[]): Promise<string> {
      const res = expectStatus(await api.post(token, 'invoices', { patient_id: patientId, items }), 201, 'draft invoice');
      return res.body.data.id as string;
    },
    async issue(invoiceId: string, day?: string, time = '10:00'): Promise<void> {
      expectStatus(await api.post(token, `invoices/${invoiceId}/issue`), 200, 'issue invoice');
      if (day) await setIssuedAt(invoiceId, day, time);
    },
    /** A manual invoice issued at once (on `day` at `time` local when given). */
    async issued(patientId: string, items: LineInput[], day?: string, time = '10:00'): Promise<string> {
      const id = await this.draft(patientId, items);
      await this.issue(id, day, time);
      return id;
    },
    async cancel(invoiceId: string): Promise<void> {
      // Audit FIN-14 (D2): an issued invoice is no longer cancelled through the API - the report fixtures keep an older cancelled invoice by setting it.
      const row = await prisma.invoice.update({ where: { id: invoiceId }, data: { status: 'cancelled', cancelled_at: new Date(), cancellation_reason: 'Issued by mistake' } });
      // The API would clear the dashboard cache with the write; a direct update has to do it too.
      await invalidateDashboard(row.organization_id, row.branch_id);
    },
    async pay(invoiceId: string, amount: string, method = 'cash', day?: string): Promise<string> {
      const body: Record<string, unknown> = { amount, payment_method: method };
      const res = expectStatus(await api.post(token, `invoices/${invoiceId}/payments`, body), 201, 'payment');
      const id = res.body.data.id as string;
      // Audit C5-19 (D5): the API refuses a date more than a week back without a reason - the fixture dates the row directly, as it does a refund.
      if (day) await prisma.payment.update({ where: { id }, data: { payment_date: parseDate(day) } });
      return id;
    },
    async refund(paymentId: string, amount: string, day?: string): Promise<string> {
      const res = expectStatus(await api.post(token, `payments/${paymentId}/refund`, { amount, refund_kind: 'payment_error', reason: 'Receipt entered in error' }), 201, 'refund');
      const id = res.body.data.id as string;
      if (day) await prisma.payment.update({ where: { id }, data: { payment_date: parseDate(day) } });
      return id;
    },
    async credit(invoiceId: string, body: { patient_amount?: string; insurer_amount?: string; procedure_id?: string }, day?: string, time = '12:00'): Promise<string> {
      const res = expectStatus(await api.post(token, `invoices/${invoiceId}/credit-notes`, { reason: 'Price correction', ...body }), 201, 'credit note');
      const id = res.body.data.id as string;
      if (day) await prisma.creditNote.update({ where: { id }, data: { created_at: localInstant(day, time) } });
      return id;
    },
    async insurerPay(companyId: string, amount: string, day: string, allocations: { invoice_id: string; amount: string }[] = []): Promise<string> {
      const res = expectStatus(
        await api.post(token, 'insurer-payments', { insurance_company_id: companyId, amount, payment_date: day, method: 'bank_transfer', allocations }),
        201,
        'insurer payment'
      );
      return res.body.data.id as string;
    },
    /** Records the patient's file type (insurance with a co-payment, or a discount file). */
    async coverage(patientId: string, body: Record<string, unknown>): Promise<void> {
      // 037 (MVP v1.33 §7 rule 13): an insurance file carries the patient's ID number and type.
      expectStatus(await api.put(token, `patients/${patientId}/coverage`, { card_expiry: '2099-01-01', national_id: '1000000099', national_id_type: 'national_id', ...body }), 200, 'coverage');
    },
  };
};

/** Money as the reports answer it: a 2-decimal string. */
export const money = (cents: number) => (cents / 100).toFixed(2);

export interface ClinicUsers {
  organizationId: string;
  branchId: string;
  ownerToken: string;
  doctor: { id: string; token: string };
  otherDoctor: { id: string; token: string };
}

/** A completed visit of `doctor` (or completed by `completeAs`) with one priced procedure; returns its issued invoice. */
export const billedVisit = async (
  app: Express,
  users: ClinicUsers,
  options: { doctorToken: string; patientId: string; procedure: Record<string, unknown>; completeAs?: string; beforeComplete?: (encounterId: string) => Promise<unknown> }
): Promise<{ encounterId: string; invoiceId: string }> => {
  const api = http(app);
  const started = expectStatus(await api.post(options.doctorToken, 'encounters', { patient_id: options.patientId, chief_complaint: 'Pain' }), 201, 'start visit');
  const encounterId = started.body.data.id as string;
  if (options.beforeComplete) await options.beforeComplete(encounterId);
  const actor = options.completeAs ?? options.doctorToken;
  expectStatus(await api.post(actor, `encounters/${encounterId}/procedures`, options.procedure), 201, 'procedure');
  const done = expectStatus(await api.post(actor, `encounters/${encounterId}/complete`), 200, 'complete visit');
  const invoiceId = done.body.data.invoice_id as string;
  if (!invoiceId) throw new Error('the completed visit has no draft invoice');
  expectStatus(await api.post(users.ownerToken, `invoices/${invoiceId}/issue`), 200, 'issue visit invoice');
  return { encounterId, invoiceId };
};

/** An accepted treatment plan of `providerId` with one item per price, invoiced whole and issued; returns the invoice. */
export const billedPlan = async (app: Express, users: ClinicUsers, options: { patientId: string; providerId: string; serviceId: string; prices: number[] }) => {
  const api = http(app);
  const owner = users.ownerToken;
  const plan = expectStatus(await api.post(owner, 'treatment-plans', { patient_id: options.patientId, title: 'Plan', provider_id: options.providerId }), 201, 'plan');
  const planId = plan.body.data.id as string;
  const phase = expectStatus(await api.post(owner, `treatment-plans/${planId}/phases`, { name: 'Phase 1' }), 201, 'phase');
  for (const [n, price] of options.prices.entries()) {
    expectStatus(
      await api.post(owner, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: options.serviceId, name: `Item ${n + 1}`, estimated_price: price }),
      201,
      'planned procedure'
    );
  }
  await api.post(owner, `treatment-plans/${planId}/present`);
  expectStatus(await api.post(owner, `treatment-plans/${planId}/accept`, { acknowledgment_method: 'verbal' }), 200, 'accept plan');
  const invoice = expectStatus(await api.post(owner, `treatment-plans/${planId}/invoices`, { scope: 'plan' }), 201, 'plan invoice');
  const invoiceId = invoice.body.data.id as string;
  expectStatus(await api.post(owner, `invoices/${invoiceId}/issue`), 200, 'issue plan invoice');
  return { planId, invoiceId };
};

/**
 * 025 US2 scenario 4 (research R3): the attribution scenario of the by-doctor and parity suites, all on the
 * organisation's today (VAT 15 %): Dr A's two visit invoices (115.00 each — one paid 115 and refunded 15, the other
 * credited 23), a visit started by Dr A and moved to Dr B while open (115.00, Dr B's), Dr B's plan invoice (230.00, paid
 * 100 by card), an invoice of Dr C's plan (115.00; Dr C has since left), a manual invoice (57.50, paid) and an insurer
 * payment of 300 with no allocation. Dr D left without any figures.
 */
export const seedAttribution = async (app: Express, users: ClinicUsers) => {
  const billing = billingWrites(app, users.ownerToken);
  const patient = async () => (await newPatient({ branchId: users.branchId })).id;
  const serviceId = (
    await prisma.service.create({ data: { branch_id: users.branchId, organization_id: users.organizationId, name: 'Bridge unit', duration: 30, default_price: 100 } })
  ).id;
  const provider = async (first: string) =>
    (
      await prisma.user.create({
        data: {
          organization_id: users.organizationId, branch_id: users.branchId, email: `${first.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}@test.clinic`,
          password_hash: 'not-used', first_name: first, last_name: 'Doctor', is_provider: true,
        },
      })
    ).id;
  const drC = await provider('Carla');
  const drD = await provider('Dalia');

  const a1 = await billedVisit(app, users, { doctorToken: users.doctor.token, patientId: await patient(), procedure: { name: 'Filling', unit_price: '100.00' } });
  const a2 = await billedVisit(app, users, { doctorToken: users.doctor.token, patientId: await patient(), procedure: { name: 'Scaling', unit_price: '100.00' } });
  // §21 Encounter #4: started by Dr A, handed to Dr B while open — the visit (and its invoice) is Dr B's.
  const moved = await billedVisit(app, users, {
    doctorToken: users.doctor.token,
    patientId: await patient(),
    procedure: { name: 'Extraction', unit_price: '100.00' },
    completeAs: users.ownerToken,
    beforeComplete: (encounterId) => prisma.encounter.update({ where: { id: encounterId }, data: { provider_id: users.otherDoctor.id } }),
  });
  // The API dates a visit by the UTC day (009); between 00:00 and 03:00 Riyadh time that is yesterday — pin the
  // organisation's day so the suites do not depend on the hour they run.
  await prisma.encounter.updateMany({ where: { branch_id: users.branchId }, data: { encounter_date: parseDate(nowInZone(TIMEZONE).date) } });
  const planB = await billedPlan(app, users, { patientId: await patient(), providerId: users.otherDoctor.id, serviceId, prices: [200] });
  const planC = await billedPlan(app, users, { patientId: await patient(), providerId: drC, serviceId, prices: [100] });
  await prisma.user.updateMany({ where: { id: { in: [drC, drD] } }, data: { status: 'inactive' } });
  const manual = await billing.issued(await patient(), [{ description: 'Night guard', unit_price: 50 }]);

  const paid = await billing.pay(a1.invoiceId, '115.00', 'cash');
  await billing.refund(paid, '15.00');
  await billing.credit(a2.invoiceId, { patient_amount: '23.00' });
  const planPayment = await billing.pay(planB.invoiceId, '100.00', 'card');
  await billing.pay(manual, '57.50', 'cash');
  const companyId = (await prisma.insuranceCompany.create({ data: { organization_id: users.organizationId, name: 'Attribution Insurer' } })).id;
  await billing.insurerPay(companyId, '300.00', nowInZone(TIMEZONE).date);
  return {
    serviceId, drC, drD, companyId, planPayment, billing,
    invoices: { a1: a1.invoiceId, a2: a2.invoiceId, moved: moved.invoiceId, planB: planB.invoiceId, planC: planC.invoiceId, manual },
  };
};

// ---- bulk rows for the appointment and patient reports (US3–US5) -----------------------------------------------------

let bulkSeq = 0;

export interface AppointmentRow {
  date: string;
  status: $Enums.AppointmentStatus;
  providerId: string;
  patientId: string;
  branchId: string;
  startTime?: string;
  rescheduledFrom?: string | null;
  rebookedFrom?: string | null;
}

/** Appointments written straight to the database (no booking rules) in one statement; returns their ids in order. */
export const insertAppointments = async (createdBy: string, rows: AppointmentRow[]): Promise<string[]> => {
  const data = rows.map((row) => {
    bulkSeq += 1;
    const start = row.startTime ?? fromMinutes(7 * 60 + (bulkSeq % 60) * 10);
    return {
      id: randomUUID(),
      branch_id: row.branchId,
      patient_id: row.patientId,
      provider_id: row.providerId,
      appointment_number: `APT-RPT-${String(bulkSeq).padStart(6, '0')}`,
      date: parseDate(row.date),
      start_time: start,
      end_time: fromMinutes(Math.min(toMinutes(start) + 30, 23 * 60 + 59)),
      duration: 30,
      status: row.status,
      rescheduled_from: row.rescheduledFrom ?? null,
      rebooked_from: row.rebookedFrom ?? null,
      created_by: createdBy,
    };
  });
  await prisma.appointment.createMany({ data });
  return data.map((d) => d.id);
};

export interface EncounterRow {
  date: string;
  status?: $Enums.EncounterStatus;
  providerId: string;
  patientId: string;
  branchId: string;
}

/** Visits written straight to the database (completed by default); returns their ids in order. */
export const insertEncounters = async (createdBy: string, rows: EncounterRow[]): Promise<string[]> => {
  const data = rows.map((row) => {
    bulkSeq += 1;
    return {
      id: randomUUID(),
      branch_id: row.branchId,
      patient_id: row.patientId,
      provider_id: row.providerId,
      encounter_number: `ENC-RPT-${String(bulkSeq).padStart(6, '0')}`,
      encounter_date: parseDate(row.date),
      status: row.status ?? 'completed',
      created_by: createdBy,
    };
  });
  await prisma.encounter.createMany({ data });
  return data.map((d) => d.id);
};

/**
 * Pins when the database "received" a migration (Prisma's `_prisma_migrations.finished_at` — the reports read the
 * communication migration's as the start of reminder figures, §21 Reporting #18); returns a function restoring it.
 */
export const pinMigration = async (name: string, at: Date): Promise<() => Promise<void>> => {
  const rows = await prisma.$queryRaw<{ finished_at: Date | null }[]>`SELECT finished_at FROM _prisma_migrations WHERE migration_name = ${name}`;
  const before = rows[0]?.finished_at ?? null;
  await prisma.$executeRaw`UPDATE _prisma_migrations SET finished_at = ${at} WHERE migration_name = ${name}`;
  return async () => {
    if (before) await prisma.$executeRaw`UPDATE _prisma_migrations SET finished_at = ${before} WHERE migration_name = ${name}`;
  };
};

/** A patient's name as the report lists answer it (first and family name; the Arabic pair when both exist). */
export const patientName = (p: { first_name: string; last_name: string }) => `${p.first_name} ${p.last_name}`;

// ---- CSV files (US7, rule 15) ----------------------------------------------------------------------------------------

export const BOM = '﻿';

/** Reads a response as raw bytes (the BOM and the encoding of a CSV file are part of what is tested). */
export const binary = (res: request.Response, callback: (err: Error | null, body: Buffer) => void) => {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  stream.on('end', () => callback(null, Buffer.concat(chunks)));
};

/** A minimal RFC 4180 reader: quoted cells, doubled quotes, CRLF rows (the BOM is left on the first cell). */
export const parseCsv = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows;
};

/** `GET /api/v1/<url>` read as bytes, in a language (`Accept-Language`). */
export const getFile = (app: Express, token: string, url: string, language: 'en' | 'ar' = 'en') =>
  request(app).get(`/api/v1/${url}`).set(bearer(token)).set('Accept-Language', language).buffer(true).parse(binary);

/** A CSV answer as text (BOM kept) and rows (BOM removed), or the status of a refusal. */
export const readCsv = async (app: Express, token: string, url: string, language: 'en' | 'ar' = 'en') => {
  const res = await getFile(app, token, url, language);
  const text = Buffer.isBuffer(res.body) ? (res.body as Buffer).toString('utf8') : '';
  return { res, status: res.status, text, rows: res.status === 200 ? parseCsv(text.replace(BOM, '')) : [] };
};
