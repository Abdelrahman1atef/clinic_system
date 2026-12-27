import dotenv from 'dotenv';

dotenv.config();

// Imported after dotenv so the shared Prisma client, Redis and env validation see the .env values.
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import type { $Enums } from '@prisma/client';
// 028: dev data tools span organisations — the audited bypass client (scripts are allow-listed); service calls run as the organisation.
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `bypassPrisma` here.
import { bypassDb as bypassPrisma } from '../src/config/db-bypass';
import { runAsOrganization } from '../src/shared/request-context';
import redis from '../src/config/redis';
import { provisionDefaultRoles, syncCatalogue } from '../src/modules/permission/permission.service';
import { addDays, nowInZone, parseDate } from '../src/shared/time';
import { assertLocalDatabase, assertNotProduction } from '../src/shared/deployment';
import {
  type BatchWriter,
  type Booking,
  type GenCtx,
  type InvoicePlan,
  STATUS_MIX,
  appointmentRow,
  createCounters,
  createRng,
  encounterRow,
  instant,
  money,
  newBatch,
  pad,
  patientRow,
  percentOf,
  pickWith,
  planInvoice,
  reminderRow,
  timed,
  writeBatch,
  writeInChunks as inChunks,
} from './lib/generators';

/**
 * 025 T040 (quickstart *Prerequisites*; SC-001, SC-006): demo data for the reports — development only.
 *
 *   npm run seed:report-demo                  a month for the walk in the seeded organisation (run `npm run seed` first):
 *                                             two doctors, every appointment status, a reschedule, a rebooked no-show,
 *                                             reminders, visit / plan / manual invoices, payments by every method, a
 *                                             refund, a credit note, insurer payments and balances in every age bucket;
 *                                             demo users (doctors, accountant, receptionist, assistant — password
 *                                             `password123`). Runs once: a second run finds DEMO-0001 and stops.
 *   npm run seed:report-demo -- --volume year a throw-away organisation (*Report Volume (025)*) with 25 000 appointments
 *                                             and 20 000 invoices over the last year and a day of 150 appointments today,
 *                                             then times the year reports (computed and cached), the dashboard of that
 *                                             day, and shows which indexes the period scans use (EXPLAIN). A second run
 *                                             only times.
 *   add --dry-run                             says what would be written, writes nothing.
 *
 * Refuses a production deployment (`APP_ENV=production`, 026 R10), and never runs against a `*_test` database. Rows are written directly (no
 * messages are queued, no audit entries); their stored totals and balances follow the billing rules (§12 rule 15).
 */

const DEMO_PASSWORD = 'password123';
const VAT_PCT = 15;
const DEMO_ORG = 'Main Clinic HQ';
const VOLUME_ORG = 'Report Volume (025)';
const CHUNK = 2_000;

// ---- guards -------------------------------------------------------------------------------------------------------

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
};

/** The database the client will open (`${VAR}` parts of the URL expanded from the environment, as Prisma does). */
const databaseName = (): string => {
  const url = (process.env.DATABASE_URL ?? '').replace(/\$\{(\w+)\}/g, (_, name: string) => process.env[name] ?? '');
  return url.split('?')[0].split('/').pop() ?? '';
};

const refuse = (reason: string): never => {
  console.error(`seed:report-demo refused — ${reason}`);
  process.exit(1);
};

// ---- small helpers ------------------------------------------------------------------------------------------------

type Ctx = GenCtx;

/** A deterministic sequence (the same data on every machine) — 026 (T067): the generator itself moved to
 * `scripts/lib/generators.ts`, shared with `scripts/perf-data.ts`. */
const random = createRng(25);
const pick = <T>(items: readonly T[]): T => pickWith(random, items);

const batchWriterOf = (): BatchWriter => ({
  invoiceCreateMany: (rows) => bypassPrisma.invoice.createMany({ data: rows as never }),
  invoiceItemCreateMany: (rows) => bypassPrisma.invoiceItem.createMany({ data: rows as never }),
  paymentCreateMany: (rows) => bypassPrisma.payment.createMany({ data: rows as never }),
  creditNoteCreateMany: (rows) => bypassPrisma.creditNote.createMany({ data: rows as never }),
});

// ---- people -------------------------------------------------------------------------------------------------------

const roleIds = async (organization_id: string) => {
  const roles = await bypassPrisma.role.findMany({ where: { organization_id, is_system: true }, select: { id: true, slug: true } });
  return new Map(roles.map((r) => [r.slug, r.id]));
};

const upsertUser = async (ctx: Pick<Ctx, 'organization_id' | 'branch_id'>, roles: Map<string, string>, user: { email: string; first: string; last: string; first_ar?: string; last_ar?: string; slug: string; provider?: boolean }) => {
  const existing = await bypassPrisma.user.findFirst({ where: { email: user.email } });
  if (existing) return existing.id;
  const created = await bypassPrisma.user.create({
    data: {
      organization_id: ctx.organization_id, branch_id: ctx.branch_id, email: user.email, password_hash: await bcrypt.hash(DEMO_PASSWORD, 10),
      first_name: user.first, last_name: user.last, first_name_ar: user.first_ar ?? null, last_name_ar: user.last_ar ?? null, is_provider: user.provider ?? false,
      user_roles: { create: [{ role_id: roles.get(user.slug)! }] },
    },
  });
  return created.id;
};

// ---- the walk month -----------------------------------------------------------------------------------------------

const seedWalk = async (dryRun: boolean) => {
  const org = await bypassPrisma.organization.findFirst({ where: { name: DEMO_ORG } });
  if (!org) refuse(`organisation "${DEMO_ORG}" not found — run \`npm run seed\` first`);
  const branch = await bypassPrisma.branch.findFirst({ where: { organization_id: org!.id }, orderBy: [{ is_main: 'desc' }, { created_at: 'asc' }] });
  const ownerRole = await bypassPrisma.role.findFirst({ where: { organization_id: org!.id, slug: 'owner' } });
  const owner = ownerRole ? await bypassPrisma.userRole.findFirst({ where: { role_id: ownerRole.id }, select: { user_id: true } }) : null;
  if (!branch || !owner) refuse('the seeded organisation has no branch or owner — run `npm run seed` first');
  const ctx: Ctx = {
    organization_id: org!.id, branch_id: branch!.id, ownerId: owner!.user_id, timezone: org!.timezone || 'Asia/Riyadh', today: nowInZone(org!.timezone || 'Asia/Riyadh').date,
    prefix: 'DEMO-',
  };
  if (await bypassPrisma.patient.findFirst({ where: { organization_id: ctx.organization_id, patient_number: 'DEMO-0001' } })) {
    console.log('The demo month is already seeded (DEMO-0001 exists) — nothing written.');
    return;
  }
  const DAYS = 45;
  const PATIENTS = 40;
  if (dryRun) {
    console.log(JSON.stringify({ mode: 'walk', dryRun: true, organization: org!.name, branch: branch!.name, today: ctx.today, days: DAYS, patients: PATIENTS, users: 5 }));
    return;
  }

  const counters = createCounters();
  const batchWriter = batchWriterOf();
  await bypassPrisma.organization.update({ where: { id: ctx.organization_id }, data: { vat_rate: VAT_PCT } });
  const roles = await roleIds(ctx.organization_id);
  const drSara = await upsertUser(ctx, roles, { email: 'sara.demo@clinic.com', first: 'Sara', last: 'Demo', first_ar: 'سارة', last_ar: 'التجريبية', slug: 'doctor', provider: true });
  const drOmar = await upsertUser(ctx, roles, { email: 'omar.demo@clinic.com', first: 'Omar', last: 'Demo', first_ar: 'عمر', last_ar: 'التجريبي', slug: 'doctor', provider: true });
  await upsertUser(ctx, roles, { email: 'accounts.demo@clinic.com', first: 'Amal', last: 'Accounts', slug: 'accountant' });
  await upsertUser(ctx, roles, { email: 'reception.demo@clinic.com', first: 'Rana', last: 'Reception', slug: 'receptionist' });
  await upsertUser(ctx, roles, { email: 'assistant.demo@clinic.com', first: 'Asma', last: 'Assistant', slug: 'assistant' });
  const doctors = [drSara, drOmar];
  const insurer =
    (await bypassPrisma.insuranceCompany.findFirst({ where: { organization_id: ctx.organization_id, name: 'Demo Insurance' } })) ??
    (await bypassPrisma.insuranceCompany.create({ data: { organization_id: ctx.organization_id, name: 'Demo Insurance', name_ar: 'تأمين تجريبي' } }));
  const services = await bypassPrisma.service.findMany({ where: { branch_id: ctx.branch_id }, select: { id: true, name: true, default_price: true }, take: 6 });
  const priced = services.length
    ? services.map((s) => ({ id: s.id as string | null, name: s.name, cents: Math.max(5_000, Math.round(Number(s.default_price ?? 0) * 100)) }))
    : [{ id: null, name: 'Composite filling', cents: 30_000 }, { id: null, name: 'Scaling', cents: 20_000 }, { id: null, name: 'Root canal', cents: 90_000 }];

  // Patients: 30 registered over the period (each referral source and none), 10 last year (the returning ones); one
  // patient with four no-shows in all.
  const patients = Array.from({ length: PATIENTS }, (_, i) => {
    const n = i + 1;
    const registered = n <= 30 ? instant(ctx, addDays(ctx.today, -Math.floor((n - 1) * 1.5)), 9 * 60 + n) : instant(ctx, addDays(ctx.today, -400 + n), 10 * 60);
    return patientRow(ctx, n, registered, { noShows: n === 7 ? 4 : n === 12 ? 3 : 0 });
  });
  await bypassPrisma.patient.createMany({ data: patients });
  const phoneOf = new Map<string, string>(patients.map((p) => [p.id, p.phone]));

  // Appointments: six a day for the period (three per doctor), the past ones settled in a realistic mix with two never
  // closed, today's in every status with two in the next hour, and a week of bookings ahead.
  const nowMinutes = nowInZone(ctx.timezone).minutes;
  const bookings: Booking[] = [];
  for (let d = DAYS; d >= -7; d -= 1) {
    const day = addDays(ctx.today, -d);
    for (let slot = 0; slot < 6; slot += 1) {
      const minutes = 9 * 60 + slot * 45;
      const status: $Enums.AppointmentStatus =
        d < 0 ? (slot % 2 ? 'confirmed' : 'scheduled') : d === 0 ? (['completed', 'checked_in', 'in_progress', 'no_show', 'cancelled', 'scheduled'] as const)[slot] : pick(STATUS_MIX);
      bookings.push({ day, minutes, status, provider_id: doctors[slot % 2], patient_id: patients[(d * 6 + slot + 400) % PATIENTS].id });
    }
  }
  // Two in the next hour today; two past appointments never closed.
  bookings.push({ day: ctx.today, minutes: Math.min(nowMinutes + 20, 23 * 60), status: 'scheduled', provider_id: drSara, patient_id: patients[2].id });
  bookings.push({ day: ctx.today, minutes: Math.min(nowMinutes + 40, 23 * 60), status: 'confirmed', provider_id: drOmar, patient_id: patients[3].id });
  bookings.push({ day: addDays(ctx.today, -3), minutes: 16 * 60, status: 'scheduled', provider_id: drSara, patient_id: patients[4].id });
  bookings.push({ day: addDays(ctx.today, -2), minutes: 16 * 60, status: 'checked_in', provider_id: drOmar, patient_id: patients[5].id });
  const appointments = bookings.map((b) => appointmentRow(ctx, counters, b));
  // A reschedule (the old one cancelled and named by the new one) and a rebooked no-show of the repeat patient.
  const moved = appointmentRow(ctx, counters, { day: addDays(ctx.today, -1), minutes: 17 * 60, status: 'cancelled', provider_id: drSara, patient_id: patients[8].id });
  const missed = appointmentRow(ctx, counters, { day: addDays(ctx.today, -5), minutes: 17 * 60, status: 'no_show', provider_id: drOmar, patient_id: patients[6].id });
  appointments.push(
    moved,
    appointmentRow(ctx, counters, { day: addDays(ctx.today, 2), minutes: 11 * 60, status: 'confirmed', provider_id: drSara, patient_id: patients[8].id, rescheduled_from: moved.id }),
    missed,
    appointmentRow(ctx, counters, { day: addDays(ctx.today, 3), minutes: 12 * 60, status: 'scheduled', provider_id: drOmar, patient_id: patients[6].id, rebooked_from: missed.id }),
    appointmentRow(ctx, counters, { day: addDays(ctx.today, -9), minutes: 17 * 60, status: 'no_show', provider_id: drSara, patient_id: patients[6].id })
  );
  await bypassPrisma.appointment.createMany({ data: appointments });

  // Visits of the completed appointments (a patient's first is a new consultation); reminders for two thirds of the past
  // appointments (one failed — not counted).
  const seen = new Set<string>();
  const encounters = appointments
    .filter((a) => a.status === 'completed')
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .map((a) => {
      const category: $Enums.VisitCategory = seen.has(a.patient_id) ? 'follow_up' : 'new_consultation';
      seen.add(a.patient_id);
      return encounterRow(ctx, counters, a, category);
    });
  await bypassPrisma.encounter.createMany({ data: encounters });
  const reminders = appointments
    .filter((a, i) => a.date.getTime() <= parseDate(ctx.today).getTime() && i % 3 !== 0)
    .map((a, i) => reminderRow(ctx, a, phoneOf.get(a.patient_id) ?? '', i === 0 ? 'failed' : pick(['sent', 'delivered', 'read'] as const)));
  await bypassPrisma.message.createMany({ data: reminders });

  // Invoices: one per visit (a consultation line on new consultations), every method, part payments, a refund, a credit
  // note; insured patients (every fifth) share with the insurer.
  const batch = newBatch();
  const methods: $Enums.PaymentMethod[] = ['cash', 'card', 'bank_transfer', 'other'];
  encounters.forEach((e, i) => {
    const day = e.encounter_date.toISOString().slice(0, 10);
    const service = priced[i % priced.length];
    const insured = Number(patients.findIndex((p) => p.id === e.patient_id)) % 5 === 0;
    const lines: InvoicePlan['lines'] = [{ description: service.name, service_id: service.id, cents: service.cents }];
    if (e.visit_category === 'new_consultation') lines.push({ description: 'Consultation', service_id: null, cents: 10_000, line_kind: 'consultation' });
    const gross = lines.reduce((s, l) => s + l.cents + percentOf(l.cents, VAT_PCT), 0);
    const patientDue = insured ? Math.round(gross * 0.2) : gross;
    const share = i % 7 === 3 ? Math.round(patientDue / 2) : i % 11 === 5 ? 0 : patientDue;
    planInvoice(ctx, counters, batch, {
      patient_id: e.patient_id, encounter_id: e.id, issueDay: day, dueDay: addDays(day, 30), lines, insurance_company_id: insured ? insurer.id : null,
      payments: share > 0 ? [{ cents: share, method: methods[i % methods.length], day, refund: i === 4 ? { cents: 2_000, day: addDays(day, 2) <= ctx.today ? addDays(day, 2) : day } : undefined }] : [],
      credit: i === 6 ? { cents: 5_000, day: addDays(day, 1) <= ctx.today ? addDays(day, 1) : day } : undefined,
    });
  });
  // Treatment plans of each doctor, invoiced whole (attributed to the plan's provider) and part paid.
  for (const [k, provider_id] of doctors.entries()) {
    const plan = await bypassPrisma.treatmentPlan.create({
      data: {
        branch_id: ctx.branch_id, organization_id: ctx.organization_id, patient_id: patients[20 + k].id, provider_id, plan_number: `DEMO-TP-${pad(k + 1, 3)}`,
        title: k ? 'Implant and crown' : 'Full-mouth restoration', status: 'accepted', total_estimated: k ? '4500.00' : '3200.00', total_final: k ? '4500.00' : '3200.00',
        presented_at: instant(ctx, addDays(ctx.today, -20), 10 * 60), accepted_at: instant(ctx, addDays(ctx.today, -18), 10 * 60), acknowledgment_method: 'verbal',
      },
    });
    const day = addDays(ctx.today, -18 + k * 5);
    planInvoice(ctx, counters, batch, {
      patient_id: plan.patient_id, treatment_plan_id: plan.id, issueDay: day, dueDay: addDays(day, 30), lines: [{ description: plan.title, cents: k ? 450_000 : 320_000 }],
      payments: [{ cents: k ? 200_000 : 150_000, method: k ? 'bank_transfer' : 'card', day }],
    });
  }
  // Manual invoices (not linked to a provider) and balances in every age bucket: not yet due, 1–30, 31–60, 61–90, over 90.
  for (const [k, ago] of [0, 15, 45, 75, 120].entries()) {
    const issue = addDays(ctx.today, -ago - 30);
    planInvoice(ctx, counters, batch, {
      patient_id: patients[25 + k].id, issueDay: issue, dueDay: addDays(issue, 30), lines: [{ description: ['Night guard', 'Whitening kit', 'Bridge', 'Veneer', 'Denture'][k], cents: 40_000 + k * 25_000 }],
      payments: k % 2 ? [{ cents: 10_000, method: 'cash', day: issue }] : [],
    });
  }
  await writeBatch(batchWriter, batch);

  // Insurer payments: one allocated in part to the insured invoices, one not allocated at all (counted whole, §21 #6).
  const owed = [...batch.insurerOwed.entries()].slice(0, 4);
  const allocated = owed.reduce((s, [, cents]) => s + Math.round(cents / 2), 0);
  const ipDay = addDays(ctx.today, -4);
  const first = await bypassPrisma.insurerPayment.create({
    data: {
      organization_id: ctx.organization_id, branch_id: ctx.branch_id, insurance_company_id: insurer.id, payment_number: 'DEMO-IP-0001', amount: money(allocated + 50_000),
      payment_date: parseDate(ipDay), method: 'bank_transfer', received_by: ctx.ownerId,
    },
  });
  for (const [invoice_id, cents] of owed) {
    const part = Math.round(cents / 2);
    await bypassPrisma.insurerPaymentAllocation.create({ data: { insurer_payment_id: first.id, invoice_id, amount: money(part) } });
    const invoice = await bypassPrisma.invoice.findUniqueOrThrow({ where: { id: invoice_id } });
    const insurerBalance = Math.round(Number(invoice.insurer_balance) * 100) - part;
    await bypassPrisma.invoice.update({
      where: { id: invoice_id },
      data: {
        insurer_paid: money(Math.round(Number(invoice.insurer_paid) * 100) + part), insurer_balance: money(insurerBalance),
        paid_amount: money(Math.round(Number(invoice.paid_amount) * 100) + part), balance: money(Math.round(Number(invoice.balance) * 100) - part),
      },
    });
  }
  await bypassPrisma.insurerPayment.create({
    data: {
      organization_id: ctx.organization_id, branch_id: ctx.branch_id, insurance_company_id: insurer.id, payment_number: 'DEMO-IP-0002', amount: '750.00',
      payment_date: parseDate(ctx.today), method: 'cheque', received_by: ctx.ownerId,
    },
  });

  console.log(JSON.stringify({
    mode: 'walk', organization: org!.name, today: ctx.today, patients: patients.length, appointments: appointments.length, visits: encounters.length,
    reminders: reminders.length, invoices: batch.invoices.length, payments: batch.payments.length, credit_notes: batch.credits.length, insurer_payments: 2,
    users: ['sara.demo@clinic.com', 'omar.demo@clinic.com', 'accounts.demo@clinic.com', 'reception.demo@clinic.com', 'assistant.demo@clinic.com'],
    password: DEMO_PASSWORD,
  }));
};

// ---- the volume year (SC-001, SC-006) -----------------------------------------------------------------------------

const VOLUME = { appointments: 25_000, invoices: 20_000, today: 150, patients: 8_000, doctors: 6 };

const seedVolume = async (ctx: Ctx, doctors: string[]) => {
  const counters = createCounters();
  const batchWriter = batchWriterOf();
  const services = await Promise.all(
    ['Composite filling', 'Scaling', 'Root canal', 'Crown', 'Extraction'].map((name, i) =>
      bypassPrisma.service.create({ data: { branch_id: ctx.branch_id, organization_id: ctx.organization_id, name, duration: 30, default_price: 150 + i * 100 } })
    )
  );
  const insurer = await bypassPrisma.insuranceCompany.create({ data: { organization_id: ctx.organization_id, name: 'Volume Insurance' } });

  console.log(`patients: ${VOLUME.patients}`);
  const patients = Array.from({ length: VOLUME.patients }, (_, i) => patientRow(ctx, i + 1, instant(ctx, addDays(ctx.today, -Math.floor(random() * 730)), 9 * 60)));
  await inChunks(patients, (rows) => bypassPrisma.patient.createMany({ data: rows }));
  const patientIds = patients.map((p) => p.id);
  const phoneOf = new Map<string, string>(patients.map((p) => [p.id, p.phone]));
  patients.length = 0;

  // The year: 25 000 appointments over the 365 days before today, a few reschedule moves; today: 150.
  console.log(`appointments: ${VOLUME.appointments} + ${VOLUME.today} today`);
  const completed: { id: string; patient_id: string; provider_id: string; date: Date }[] = [];
  const firstSeen = new Set<string>();
  let reminders: ReturnType<typeof reminderRow>[] = [];
  const perDay = VOLUME.appointments / 365;
  let made = 0;
  for (let d = 365; d >= 0; d -= 1) {
    const day = addDays(ctx.today, -d);
    const count = d === 0 ? VOLUME.today : Math.round(perDay * (366 - d)) - made;
    if (d > 0) made += count;
    const rows = Array.from({ length: count }, (_, slot) => {
      const status: $Enums.AppointmentStatus = d === 0 ? (['completed', 'checked_in', 'in_progress', 'scheduled', 'confirmed', 'no_show', 'cancelled'] as const)[slot % 7] : pick(STATUS_MIX);
      return appointmentRow(ctx, counters, { day, minutes: 8 * 60 + (slot % 24) * 30, status, provider_id: doctors[slot % doctors.length], patient_id: pick(patientIds) });
    });
    // One in thirty cancellations is a reschedule move (named by the next appointment of the day).
    rows.forEach((row, i) => {
      if (row.status === 'cancelled' && i + 1 < rows.length && i % 30 === 0) rows[i + 1].rescheduled_from = row.id;
    });
    await bypassPrisma.appointment.createMany({ data: rows });
    for (const row of rows) {
      if (row.status === 'completed') completed.push({ id: row.id, patient_id: row.patient_id, provider_id: row.provider_id, date: row.date });
      if (d > 0 && random() < 0.5) reminders.push(reminderRow(ctx, row, phoneOf.get(row.patient_id) ?? '', 'delivered'));
    }
    if (reminders.length >= CHUNK) {
      await bypassPrisma.message.createMany({ data: reminders });
      reminders = [];
    }
  }
  if (reminders.length) await bypassPrisma.message.createMany({ data: reminders });

  console.log(`visits: ${completed.length}`);
  const encounters = completed.map((a) => {
    const category: $Enums.VisitCategory = firstSeen.has(a.patient_id) ? 'follow_up' : 'new_consultation';
    firstSeen.add(a.patient_id);
    return encounterRow(ctx, counters, a, category);
  });
  await inChunks(encounters, (rows) => bypassPrisma.encounter.createMany({ data: rows }));

  // 20 000 invoices: the visits first, then manual invoices to make up the number; payments for most, some refunds and
  // credit notes, every tenth insured.
  console.log(`invoices: ${VOLUME.invoices}`);
  const methods: $Enums.PaymentMethod[] = ['cash', 'card', 'bank_transfer', 'other'];
  for (let start = 0; start < VOLUME.invoices; start += CHUNK) {
    const batch = newBatch();
    for (let i = start; i < Math.min(start + CHUNK, VOLUME.invoices); i += 1) {
      const visit = encounters[i];
      const day = visit ? visit.encounter_date.toISOString().slice(0, 10) : addDays(ctx.today, -Math.floor(random() * 365));
      const service = services[i % services.length];
      const cents = Math.round(Number(service.default_price) * 100);
      const insured = i % 10 === 0;
      const due = (insured ? Math.round(cents * 1.15 * 0.2) : Math.round(cents * 1.15));
      planInvoice(ctx, counters, batch, {
        patient_id: visit?.patient_id ?? pick(patientIds), encounter_id: visit?.id ?? null, issueDay: day, dueDay: addDays(day, 30),
        lines: [{ description: service.name, service_id: service.id, cents }], insurance_company_id: insured ? insurer.id : null,
        payments: i % 9 === 4 ? [] : [{ cents: i % 13 === 6 ? Math.round(due / 2) : due, method: methods[i % 4], day, refund: i % 50 === 7 ? { cents: 1_000, day } : undefined }],
        credit: i % 100 === 11 ? { cents: 1_500, day } : undefined,
      });
    }
    await writeBatch(batchWriter, batch);
  }
  // A few hundred insurer payments over the year.
  const insurerPayments = Array.from({ length: 200 }, (_, i) => ({
    id: randomUUID(), organization_id: ctx.organization_id, branch_id: ctx.branch_id, insurance_company_id: insurer.id, payment_number: `${ctx.prefix}IP-${pad(i + 1, 5)}`,
    amount: money(50_000 + Math.floor(random() * 200_000)), payment_date: parseDate(addDays(ctx.today, -Math.floor(random() * 365))), method: 'bank_transfer' as const,
    received_by: ctx.ownerId,
  }));
  await bypassPrisma.insurerPayment.createMany({ data: insurerPayments });
};

type PlanRow = { 'QUERY PLAN': string };

const planOf = async (label: string, query: Promise<PlanRow[]>) => {
  const rows = await query;
  const text = rows.map((r) => r['QUERY PLAN']).join('\n');
  // `Index Scan using <index> on <table>`, `Index Only Scan using <index> …`, `Bitmap Index Scan on <index>`.
  const used = [...text.matchAll(/Index (?:Only )?Scan (?:Backward )?using (\w+)/g), ...text.matchAll(/Bitmap Index Scan on (\w+)/g)].map((m) => m[1]);
  return { label, indexes: [...new Set(used)], seq_scans: [...new Set([...text.matchAll(/Seq Scan on (\w+)/g)].map((m) => m[1]))] };
};

/** The period scans of the reports for one window — the T002 indexes serve the narrow windows (a day, a month). */
const explainWindow = (ctx: Ctx, window: string, fromDay: string, toDay: string) => {
  const from = parseDate(fromDay);
  const to = parseDate(addDays(toDay, 1));
  return [
    planOf(`${window}: payments by payment date`, bypassPrisma.$queryRaw<PlanRow[]>`EXPLAIN SELECT sum(p.amount) FROM payments p WHERE p.organization_id = ${ctx.organization_id}::uuid AND p.payment_date >= ${from} AND p.payment_date < ${to}`),
    planOf(`${window}: invoices by issue time`, bypassPrisma.$queryRaw<PlanRow[]>`EXPLAIN SELECT sum(i.total) FROM invoices i WHERE i.organization_id = ${ctx.organization_id}::uuid AND i.issued_at >= ${from} AND i.issued_at < ${to}`),
    planOf(`${window}: credit notes by time`, bypassPrisma.$queryRaw<PlanRow[]>`EXPLAIN SELECT sum(c.patient_amount) FROM credit_notes c WHERE c.organization_id = ${ctx.organization_id}::uuid AND c.created_at >= ${from} AND c.created_at < ${to}`),
    planOf(`${window}: registrations of a branch`, bypassPrisma.$queryRaw<PlanRow[]>`EXPLAIN SELECT count(*) FROM patients p WHERE p.branch_id = ${ctx.branch_id}::uuid AND p.registration_date >= ${from} AND p.registration_date < ${to}`),
  ];
};

const timeVolume = async (ctx: Ctx) => {
  // Imported here: the report module pulls in the app's services (and their queues) only when timing.
  const reportService = await import('../src/modules/report/report.service');
  const actor = { id: ctx.ownerId, organization_id: ctx.organization_id, branch_id: ctx.branch_id };
  const io = { t: (key: string) => key, language: 'en' as const, meta: { ip_address: null, user_agent: 'seed-report-demo' } };
  const year = { from: addDays(ctx.today, -364), to: ctx.today };
  const results: { label: string; ms: number }[] = [];
  const run = async (label: string, call: (fresh: boolean) => Promise<unknown>) => {
    for (const fresh of [true, false]) {
      const { ms } = await timed(label, () => runAsOrganization(ctx.organization_id, () => call(fresh)));
      results.push({ label: `${label} ${fresh ? 'computed (fresh)' : 'cached'}`, ms });
    }
  };
  await run('year revenue', (fresh) => reportService.getRevenue({ ...year, fresh }, actor, 'all', io));
  await run('year revenue by doctor', (fresh) => reportService.getRevenueByDoctor({ ...year, fresh }, actor, 'all', io));
  await run('year revenue by service', (fresh) => reportService.getRevenueByService({ ...year, fresh }, actor, 'all', io));
  await run('year appointments', (fresh) => reportService.getAppointments({ ...year, fresh }, actor, 'all', io));
  await run('year patients', (fresh) => reportService.getPatients({ ...year, fresh }, actor, 'all', io));
  await run('outstanding', (fresh) => reportService.getOutstanding({ fresh }, actor, 'all', io));
  await run('dashboard (150 appointments today)', (fresh) => reportService.getDashboard({ fresh }, actor, 'all'));

  const plans = await Promise.all([
    ...explainWindow(ctx, 'day', ctx.today, ctx.today),
    ...explainWindow(ctx, 'month', addDays(ctx.today, -30), ctx.today),
    ...explainWindow(ctx, 'year', year.from, year.to),
    planOf('reschedule moves of a day', bypassPrisma.$queryRaw<PlanRow[]>`EXPLAIN SELECT count(*) FROM appointments a WHERE a.branch_id = ${ctx.branch_id}::uuid AND a.date = ${parseDate(ctx.today)} AND a.status = 'cancelled' AND EXISTS (SELECT 1 FROM appointments n WHERE n.rescheduled_from = a.id)`),
  ]);
  console.log(JSON.stringify({ mode: 'volume', today: ctx.today, timings_ms: results, explain: plans }, null, 2));
};

const volume = async (dryRun: boolean) => {
  const existing = await bypassPrisma.organization.findFirst({ where: { name: VOLUME_ORG } });
  if (dryRun) {
    console.log(JSON.stringify({ mode: 'volume', dryRun: true, exists: !!existing, ...VOLUME }));
    return;
  }
  let ctx: Ctx;
  if (existing) {
    const branch = await bypassPrisma.branch.findFirstOrThrow({ where: { organization_id: existing.id } });
    const owner = await bypassPrisma.user.findFirstOrThrow({ where: { organization_id: existing.id, email: 'volume.owner@clinic.com' } });
    ctx = { organization_id: existing.id, branch_id: branch.id, ownerId: owner.id, timezone: existing.timezone, today: nowInZone(existing.timezone).date, prefix: 'V-' };
    console.log(`"${VOLUME_ORG}" exists — timing only.`);
  } else {
    const org = await bypassPrisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: VOLUME_ORG, email: 'volume@clinic.test', phone: '+966500025025', vat_rate: VAT_PCT } });
    const branch = await bypassPrisma.branch.create({ data: { organization_id: org.id, name: 'Volume branch', code: 'VOL-01', is_main: true, country: 'SA' } });
    await runAsOrganization(org.id, async () => {
      await syncCatalogue();
      await provisionDefaultRoles(org.id);
    });
    const roles = await roleIds(org.id);
    const base = { organization_id: org.id, branch_id: branch.id };
    const ownerId = await upsertUser(base, roles, { email: 'volume.owner@clinic.com', first: 'Volume', last: 'Owner', slug: 'owner' });
    ctx = { ...base, ownerId, timezone: org.timezone, today: nowInZone(org.timezone).date, prefix: 'V-' };
    const doctors: string[] = [];
    for (let i = 1; i <= VOLUME.doctors; i += 1) {
      doctors.push(await upsertUser(base, roles, { email: `volume.doctor${i}@clinic.com`, first: `Doctor${i}`, last: 'Volume', slug: 'doctor', provider: true }));
    }
    const seeded = await timed('seeding', () => seedVolume(ctx, doctors));
    console.log(`seeded in ${seeded.ms} ms`);
    // Fresh statistics for the bulk-loaded tables, as autovacuum would give a settled database.
    await bypassPrisma.$executeRaw`ANALYZE appointments, encounters, patients, invoices, invoice_items, payments, credit_notes, messages, insurer_payments`;
  }
  await timeVolume(ctx);
};

async function main() {
  // 026 (R10, FR-009): aligned with the other development-only commands — refuses a production deployment.
  assertNotProduction('seed-report-demo');
  // Audit tooling item: `APP_ENV` is a label (staging is not production) - the demo data goes only into a database on this machine.
  assertLocalDatabase('seed-report-demo');
  const database = databaseName();
  if (!database || /_test$/i.test(database)) refuse(`database "${database}" — never a *_test database`);
  const dryRun = flag('--dry-run');
  const mode = option('--volume');
  if (mode !== undefined && mode !== 'year') refuse(`--volume takes "year" (got "${mode}")`);
  if (mode === 'year') await volume(dryRun);
  else await seedWalk(dryRun);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await bypassPrisma.$disconnect();
    redis.disconnect();
    // The report module's queues (imported for the timings) keep the process alive otherwise.
    setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
  });
