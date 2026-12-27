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
import { seedOrganization as seedClinicalCatalog } from '../src/modules/clinical-catalog/clinical-catalog.service';
import { seedOrganization as seedCommunication } from '../src/modules/communication/communication.seed';
import { addDays, nowInZone, parseDate } from '../src/shared/time';
import { assertNotProduction } from '../src/shared/deployment';
import {
  type BatchWriter,
  type Booking,
  type GenCtx,
  PAYMENT_METHODS,
  STATUS_MIX,
  appointmentRow,
  createCounters,
  createRng,
  encounterRow,
  newBatch,
  patientRow,
  pickWith,
  planInvoice,
  timed,
  writeBatch,
  writeInChunks,
} from './lib/generators';

/**
 * 026 (T067, R25, D15): the pilot-plus performance dataset — one organisation, two years of a busy clinic's
 * activity, used by `scripts/perf-timing.ts` to measure the busiest reads against the D14 budgets.
 *
 *   npx tsx scripts/perf-data.ts            generates the dataset (≈ 10–20 min); a second run finds it already
 *                                            complete and does nothing further.
 *   npx tsx scripts/perf-data.ts --dry-run   says what would be written, writes nothing.
 *
 * Development only (`assertNotProduction`); refuses a `*_test` database and refuses to touch an existing
 * organisation named *Pilot Plus (026)* whose patients were not created by a previous run of this script (every
 * patient this script creates carries the `PLT-` number prefix — anything else under that name means the name was
 * reused for real data, and this script must never touch it).
 */

const PILOT_ORG = 'Pilot Plus (026)';
const PILOT_PASSWORD = 'password123';
const PREFIX = 'PLT-';
const DOCTORS = 6;

// D15: "about" — the generation below approximates these from the status mix and invoice/payment plan, rather than
// forcing exact counts row by row (a real clinic's data is not exact either).
const VOLUME = {
  patients: 20_000,
  appointmentsOverTwoYears: 59_850,
  todayAppointments: 150, // + the above = ~60 000 total (D15), with a realistically busy "today".
  days: 730,
  invoices: 45_000,
  auditLogs: 1_000_000,
};

const refuse = (reason: string): never => {
  console.error(`perf-data refused — ${reason}`);
  process.exit(1);
};

/** The database the client will open (`${VAR}` parts of the URL expanded from the environment, as Prisma does). */
const databaseName = (): string => {
  const url = (process.env.DATABASE_URL ?? '').replace(/\$\{(\w+)\}/g, (_, name: string) => process.env[name] ?? '');
  return url.split('?')[0].split('/').pop() ?? '';
};

const random = createRng(2026);
const pick = <T>(items: readonly T[]): T => pickWith(random, items);

const roleIds = async (organization_id: string) => {
  const roles = await bypassPrisma.role.findMany({ where: { organization_id, is_system: true }, select: { id: true, slug: true } });
  return new Map(roles.map((r) => [r.slug, r.id]));
};

const upsertUser = async (
  ctx: Pick<GenCtx, 'organization_id' | 'branch_id'>,
  roles: Map<string, string>,
  user: { email: string; first: string; last: string; slug: string; provider?: boolean }
) => {
  const existing = await bypassPrisma.user.findFirst({ where: { email: user.email } });
  if (existing) return existing.id;
  const created = await bypassPrisma.user.create({
    data: {
      organization_id: ctx.organization_id, branch_id: ctx.branch_id, email: user.email, password_hash: await bcrypt.hash(PILOT_PASSWORD, 10),
      first_name: user.first, last_name: user.last, is_provider: user.provider ?? false,
      user_roles: { create: [{ role_id: roles.get(user.slug)! }] },
    },
  });
  return created.id;
};

const batchWriterOf = (): BatchWriter => ({
  invoiceCreateMany: (rows) => bypassPrisma.invoice.createMany({ data: rows as never }),
  invoiceItemCreateMany: (rows) => bypassPrisma.invoiceItem.createMany({ data: rows as never }),
  paymentCreateMany: (rows) => bypassPrisma.payment.createMany({ data: rows as never }),
  creditNoteCreateMany: (rows) => bypassPrisma.creditNote.createMany({ data: rows as never }),
});

/** Every patient this script creates — so a re-run (or a guard check) can tell "ours" from anything else. */
const isOurPatientNumber = (patient_number: string) => patient_number.startsWith(PREFIX);

const AUDIT_ACTIONS: $Enums.AuditAction[] = ['create', 'read', 'update', 'delete', 'login', 'logout', 'export', 'print'];
const AUDIT_ENTITY_TYPES = ['patient', 'appointment', 'encounter', 'invoice', 'payment', 'user'];

const auditLogRow = (ctx: Pick<GenCtx, 'organization_id' | 'branch_id'>, userIds: string[], createdAt: Date) => ({
  id: randomUUID(),
  organization_id: ctx.organization_id,
  branch_id: ctx.branch_id,
  user_id: pick(userIds),
  action: pick(AUDIT_ACTIONS),
  entity_type: pick(AUDIT_ENTITY_TYPES),
  entity_id: randomUUID(),
  description: 'Performance fixture entry',
  created_at: createdAt,
});

/**
 * Writes audit-log rows `[from, target)`, `created_at` spread evenly over the last `VOLUME.days` ending today —
 * the slowest step by far (1 000 000 rows), so it is the one step this script can resume: a run interrupted here
 * (killed, out of memory, …) leaves the organisation's patients/appointments/invoices/payments already complete
 * and correct, and `main()` tops up just the remaining audit-log rows on the next run rather than refusing outright.
 */
const seedAuditLogs = async (ctx: Pick<GenCtx, 'organization_id' | 'branch_id' | 'today'>, userIds: string[], target: number, from = 0) => {
  const rows: ReturnType<typeof auditLogRow>[] = new Array(5_000);
  const msPerEntry = (VOLUME.days * 24 * 60 * 60_000) / target;
  let written = from;
  while (written < target) {
    const n = Math.min(5_000, target - written);
    for (let i = 0; i < n; i += 1) {
      const createdAt = new Date(parseDate(ctx.today).getTime() - Math.round((written + i) * msPerEntry));
      rows[i] = auditLogRow(ctx, userIds, createdAt);
    }
    await bypassPrisma.auditLog.createMany({ data: n === rows.length ? rows : rows.slice(0, n) });
    written += n;
  }
  return written - from;
};

async function generate(ctx: GenCtx, doctors: string[], userIds: string[]) {
  const counters = createCounters();
  const batchWriter = batchWriterOf();

  const services = await Promise.all(
    ['Composite filling', 'Scaling', 'Root canal', 'Crown', 'Extraction', 'Cleaning'].map((name, i) =>
      bypassPrisma.service.create({ data: { branch_id: ctx.branch_id, organization_id: ctx.organization_id, name, duration: 30, default_price: 120 + i * 80 } })
    )
  );
  const insurer = await bypassPrisma.insuranceCompany.create({ data: { organization_id: ctx.organization_id, name: 'Pilot Insurance' } });

  console.log(`patients: ${VOLUME.patients}`);
  const seeded = await timed('seed patients', async () => {
    const patients = Array.from({ length: VOLUME.patients }, (_, i) =>
      patientRow(ctx, i + 1, new Date(parseDate(addDays(ctx.today, -Math.floor(random() * VOLUME.days))).getTime() + 9 * 60 * 60_000), { numberWidth: 6 })
    );
    await writeInChunks(patients, (rows) => bypassPrisma.patient.createMany({ data: rows }), 2_000);
    return patients;
  });
  console.log(`  ${seeded.ms} ms`);
  const patientIds = seeded.value.map((p) => p.id);
  console.log(`appointments: ${VOLUME.appointmentsOverTwoYears} + ${VOLUME.todayAppointments} today`);

  const appointmentsTimed = await timed('seed appointments + visits', async () => {
    const all: ReturnType<typeof appointmentRow>[] = [];
    const perDay = VOLUME.appointmentsOverTwoYears / VOLUME.days;
    let made = 0;
    for (let d = VOLUME.days; d >= 0; d -= 1) {
      const day = addDays(ctx.today, -d);
      const count = d === 0 ? VOLUME.todayAppointments : Math.round(perDay * (VOLUME.days + 1 - d)) - made;
      if (d > 0) made += count;
      for (let slot = 0; slot < count; slot += 1) {
        const status: $Enums.AppointmentStatus =
          d === 0
            ? (['completed', 'checked_in', 'in_progress', 'scheduled', 'confirmed', 'no_show', 'cancelled'] as const)[slot % 7]
            : pick(STATUS_MIX);
        const booking: Booking = {
          day, minutes: 8 * 60 + (slot % 20) * 30, status, provider_id: doctors[slot % doctors.length], patient_id: pick(patientIds),
        };
        all.push(appointmentRow(ctx, counters, booking));
      }
    }
    await writeInChunks(all, (rows) => bypassPrisma.appointment.createMany({ data: rows }), 2_000);

    const firstSeen = new Set<string>();
    const completed = all
      .filter((a) => a.status === 'completed')
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map((a) => {
        const category: $Enums.VisitCategory = firstSeen.has(a.patient_id) ? 'follow_up' : 'new_consultation';
        firstSeen.add(a.patient_id);
        return encounterRow(ctx, counters, a, category);
      });
    await writeInChunks(completed, (rows) => bypassPrisma.encounter.createMany({ data: rows }), 2_000);
    return { appointments: all.length, visits: completed.length, completed };
  });
  console.log(`  ${appointmentsTimed.ms} ms (${appointmentsTimed.value.appointments} appointments, ${appointmentsTimed.value.visits} visits)`);
  const { completed } = appointmentsTimed.value;

  console.log(`invoices: ${VOLUME.invoices}`);
  const invoicesTimed = await timed('seed invoices + payments', async () => {
    let paymentRows = 0;
    for (let start = 0; start < VOLUME.invoices; start += 2_000) {
      const batch = newBatch();
      for (let i = start; i < Math.min(start + 2_000, VOLUME.invoices); i += 1) {
        const visit = completed[i];
        const day = visit ? visit.encounter_date.toISOString().slice(0, 10) : addDays(ctx.today, -Math.floor(random() * VOLUME.days));
        const service = services[i % services.length];
        const cents = Math.round(Number(service.default_price) * 100);
        const insured = i % 10 === 0;
        const due = insured ? Math.round(cents * 1.15 * 0.2) : Math.round(cents * 1.15);
        planInvoice(ctx, counters, batch, {
          patient_id: visit?.patient_id ?? pick(patientIds), encounter_id: visit?.id ?? null, issueDay: day, dueDay: addDays(day, 30),
          lines: [{ description: service.name, service_id: service.id, cents }], insurance_company_id: insured ? insurer.id : null,
          // D15: ~50 000 payment rows from 45 000 invoices — every invoice gets one payment, one in nine also a refund row.
          payments: [{ cents: due, method: PAYMENT_METHODS[i % PAYMENT_METHODS.length], day, refund: i % 9 === 4 ? { cents: 1_000, day } : undefined }],
        });
      }
      paymentRows += batch.payments.length;
      await writeBatch(batchWriter, batch);
    }
    return { invoices: VOLUME.invoices, payments: paymentRows };
  });
  console.log(`  ${invoicesTimed.ms} ms (${invoicesTimed.value.invoices} invoices, ${invoicesTimed.value.payments} payments)`);

  console.log(`audit log entries: ${VOLUME.auditLogs}`);
  const auditTimed = await timed('seed audit logs', () => seedAuditLogs(ctx, userIds, VOLUME.auditLogs));
  console.log(`  ${auditTimed.ms} ms`);

  await bypassPrisma.$executeRaw`ANALYZE patients, appointments, encounters, invoices, invoice_items, payments, audit_logs`;

  return {
    patients: VOLUME.patients, appointments: appointmentsTimed.value.appointments, visits: appointmentsTimed.value.visits,
    invoices: invoicesTimed.value.invoices, payments: invoicesTimed.value.payments, audit_logs: auditTimed.value,
  };
}

async function main() {
  assertNotProduction('perf-data');
  const database = databaseName();
  if (!database || /_test$/i.test(database)) refuse(`database "${database}" — never a *_test database`);

  const dryRun = process.argv.includes('--dry-run');
  const existing = await bypassPrisma.organization.findFirst({ where: { name: PILOT_ORG } });
  if (existing) {
    const total = await bypassPrisma.patient.count({ where: { organization_id: existing.id } });
    const sample = await bypassPrisma.patient.findMany({ where: { organization_id: existing.id }, select: { patient_number: true }, take: 50 });
    if (sample.some((p) => !isOurPatientNumber(p.patient_number))) {
      refuse(`organisation "${PILOT_ORG}" already holds patients this script did not create — never touched`);
    }
    if (dryRun) {
      console.log(JSON.stringify({ mode: 'perf-data', dryRun: true, exists: true, ...VOLUME, patients: total }));
      return;
    }
    if (total >= VOLUME.patients) {
      // Patients/appointments/encounters/invoices/payments are generated in one pass before the (far slower)
      // audit logs — so reaching the patient target means every one of those is complete. Only the audit logs,
      // which `seedAuditLogs` can top up safely (no numbering/uniqueness to collide with), might still be short.
      const auditCount = await bypassPrisma.auditLog.count({ where: { organization_id: existing.id } });
      if (auditCount >= VOLUME.auditLogs) {
        console.log(`"${PILOT_ORG}" is already fully generated (${total} patients, ${auditCount} audit log entries) — nothing written.`);
        return;
      }
      console.log(`"${PILOT_ORG}" already has ${total} patients but only ${auditCount} of ${VOLUME.auditLogs} audit log entries — resuming audit logs only.`);
      const branch = await bypassPrisma.branch.findFirstOrThrow({ where: { organization_id: existing.id } });
      const users = await bypassPrisma.user.findMany({ where: { organization_id: existing.id }, select: { id: true } });
      const resumeCtx: Pick<GenCtx, 'organization_id' | 'branch_id' | 'today'> = {
        organization_id: existing.id, branch_id: branch.id, today: nowInZone(existing.timezone).date,
      };
      const written = await timed('resume audit logs', () => seedAuditLogs(resumeCtx, users.map((u) => u.id), VOLUME.auditLogs, auditCount));
      console.log(`  ${written.ms} ms (${written.value} rows)`);
      console.log(JSON.stringify({ mode: 'perf-data', resumed: 'audit_logs', written: written.value, audit_logs: auditCount + written.value }));
      return;
    }
    if (total > 0) refuse(`organisation "${PILOT_ORG}" has ${total} of ${VOLUME.patients} patients — a previous run did not finish; drop it and re-run`);
  } else if (dryRun) {
    console.log(JSON.stringify({ mode: 'perf-data', dryRun: true, exists: false, ...VOLUME }));
    return;
  }

  const org = existing ?? (await bypassPrisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: PILOT_ORG, email: 'pilot@clinic.test', phone: '+966500099099', vat_rate: 15 } }));
  const branch =
    (await bypassPrisma.branch.findFirst({ where: { organization_id: org.id } })) ??
    (await bypassPrisma.branch.create({ data: { organization_id: org.id, name: 'Main', code: 'PLT-01', is_main: true, country: 'SA' } }));
  await runAsOrganization(org.id, async () => {
    await syncCatalogue();
    await provisionDefaultRoles(org.id);
    await seedClinicalCatalog(org.id);
    await seedCommunication(org.id);
  });
  const roles = await roleIds(org.id);
  const base = { organization_id: org.id, branch_id: branch.id };
  const ownerId = await upsertUser(base, roles, { email: 'pilot.owner@clinic.com', first: 'Pilot', last: 'Owner', slug: 'owner' });
  const doctors: string[] = [];
  for (let i = 1; i <= DOCTORS; i += 1) {
    doctors.push(await upsertUser(base, roles, { email: `pilot.doctor${i}@clinic.com`, first: `Doctor${i}`, last: 'Pilot', slug: 'doctor', provider: true }));
  }
  const receptionistId = await upsertUser(base, roles, { email: 'pilot.reception@clinic.com', first: 'Pilot', last: 'Reception', slug: 'receptionist' });
  const userIds = [ownerId, receptionistId, ...doctors];

  const ctx: GenCtx = { organization_id: org.id, branch_id: branch.id, ownerId, timezone: org.timezone, today: nowInZone(org.timezone).date, prefix: PREFIX };
  const counts = await generate(ctx, doctors, userIds);
  console.log(JSON.stringify({
    mode: 'perf-data', organization: PILOT_ORG, owner: 'pilot.owner@clinic.com', password: PILOT_PASSWORD, ...counts,
  }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await bypassPrisma.$disconnect();
    redis.disconnect();
    setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
  });
