import fs from 'node:fs';
import os from 'node:os';
import type { Express } from 'express';
import type request from 'supertest';
import { chunkArray as chunks, pad } from '../../scripts/lib/generators';

/**
 * 024 T042 (SC-001, SC-005): the segment engine at clinic scale — 20 000 patients of one organisation, a few hundred
 * visits, invoices, appointments and treatment plans so the computed fields' subqueries have work. Asserts that a preview
 * (the count, the marketing reach and the sample) answers within 2 seconds and that an export of 10 000 rows is ready
 * within 10 seconds, and logs the timings; the paragraph below says where they are kept.
 *
 * Skipped unless `PERF=1`: it seeds a large data set and must run alone —
 *   PERF=1 npx jest tests/segmentation/performance.test.ts --runInBand --forceExit
 * The app and the database helpers are imported inside `beforeAll`, so a skipped run opens no connection.
 *
 * **Where the timings go, and why the gate is `PERF=1` rather than CI (#618).** This file used to say "T043 records them in
 * `docs/status-report.md`" - a task number from 079 that is e-invoice continuity, and a file that has never existed in the
 * repository. Nothing recorded these numbers anywhere. `.github/workflows/perf-segmentation.yml` now runs this file weekly and
 * on demand with `PERF=1`, and uploads `perf-segmentation.json`, which this file writes when `PERF_RECORD_PATH` is set: the
 * four timings, the thresholds, the patient count, and the machine they were measured on. That workflow **records and does not
 * gate**, because a wall-clock threshold on a shared runner is a number about the runner as much as about the code - the same
 * shape this repository keeps closing. A threshold that matters is measured on a named machine, per the plan's OD-40 method.
 *
 * `chunks`/`pad` are 026 (T067)'s shared `scripts/lib/generators.ts` (`chunkArray`/`pad`) — the same helpers
 * `scripts/seed-report-demo.ts` and `scripts/perf-data.ts` use, rather than a third copy of each.
 */

const maybe = process.env.PERF === '1' ? describe : describe.skip;

const PATIENTS = 20_000;
const BATCH = 1_000;
const PREVIEW_LIMIT_MS = 2_000;
const EXPORT_LIMIT_MS = 10_000;
const CITIES = ['Riyadh', 'Jeddah', 'Dammam', 'Mecca', 'Medina'];
const TAGS = ['VIP', 'Ortho', 'Implant', 'Kids', 'Whitening'];
const NATIONALITIES = ['SA', 'EG', 'JO', 'IN', 'PK'];
const REFERRALS = ['walk_in', 'social_media', 'referral', 'insurance', 'advertising', 'other'] as const;

/** A day of a year as `YYYY-MM-DD` (days 0–364 of a non-leap year spread over the months). */
const dayOf = (year: number, n: number) => {
  const d = new Date(Date.UTC(year, 0, 1 + (n % 365)));
  return d.toISOString().slice(0, 10);
};

/** Reads the response as raw bytes (the export is a file). */
const binary = (res: request.Response, callback: (err: Error | null, body: Buffer) => void) => {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunksRead: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunksRead.push(chunk));
  stream.on('end', () => callback(null, Buffer.concat(chunksRead)));
};

maybe('segmentation at 20 000 patients (SC-001, SC-005)', () => {
  let app: Express;
  let supertest: typeof request;
  let db: typeof import('../setup/db');
  let auth: typeof import('../setup/auth');
  let ctx: import('../setup/auth').SeededContext;
  let owner: string;
  let exportSegmentId: string;
  const timings: Record<string, number> = {};

  const timed = async <T>(label: string, run: () => Promise<T>): Promise<T> => {
    const started = performance.now();
    const result = await run();
    timings[label] = Math.round(performance.now() - started);
    return result;
  };

  const preview = (filters: unknown) => supertest(app).post('/api/v1/segments/preview').set(auth.bearer(owner)).send({ filters });

  beforeAll(async () => {
    app = (await import('../../src/app')).default;
    supertest = (await import('supertest')).default;
    db = await import('../setup/db');
    auth = await import('../setup/auth');
    const { parseDate } = await import('../../src/shared/time');
    const { prisma } = db;

    await db.resetDb();
    ctx = await auth.seedOrgBranchAdmin();
    owner = await auth.loginAs(app);
    const branchB = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NORTH' } })).id;

    const seedStarted = performance.now();
    // 20 000 patients: half female (the 10 000-row export), ages 18–79, five cities, tags, two branches.
    const patients = Array.from({ length: PATIENTS }, (_, i) => ({
      branch_id: i % 4 === 3 ? branchB : ctx.branchId,
      patient_number: `PRF-${pad(i + 1, 6)}`,
      first_name: `Patient${i + 1}`,
      last_name: 'Perf',
      first_name_ar: i % 3 === 0 ? 'سارة' : null,
      last_name_ar: i % 3 === 0 ? 'أحمد' : null,
      phone: `+9665${10_000_000 + i}`,
      whatsapp_number: i % 7 === 0 ? `+9665${30_000_000 + i}` : null,
      email: i % 2 === 0 ? `p${i + 1}@perf.test` : null,
      gender: i % 2 === 0 ? ('female' as const) : ('male' as const),
      date_of_birth: parseDate(dayOf(1947 + (i % 61), i)),
      city: i % 11 === 0 ? null : CITIES[i % CITIES.length],
      country: 'Saudi Arabia',
      nationality: NATIONALITIES[i % NATIONALITIES.length],
      preferred_language: i % 3 === 0 ? 'ar' : 'en',
      referral_source: REFERRALS[i % REFERRALS.length],
      tags: i % 5 === 0 ? [] : [TAGS[i % TAGS.length], ...(i % 13 === 0 ? ['Recall'] : [])],
      registration_date: new Date(`${dayOf(2018 + (i % 8), i * 3)}T09:00:00.000Z`),
      last_visit_date: i % 3 === 0 ? parseDate(dayOf(2024 + (i % 2), i)) : null,
    }));
    for (const batch of chunks(patients, BATCH)) await prisma.patient.createMany({ data: batch });
    const ids = (await prisma.patient.findMany({ where: { branch: { organization_id: ctx.organizationId } }, select: { id: true }, orderBy: { patient_number: 'asc' } })).map((p) => p.id);
    expect(ids).toHaveLength(PATIENTS);

    // Consent records for 60 % of them, marketing on for two thirds of those.
    const consents = ids.filter((_, i) => i % 5 < 3).map((patient_id, i) => ({ patient_id, marketing_opt_in: i % 3 !== 2, whatsapp_opt_in: i % 10 !== 0, sms_opt_in: i % 15 !== 0 }));
    for (const batch of chunks(consents, BATCH)) await prisma.marketingConsent.createMany({ data: batch });

    // A few hundred visits, open invoices, upcoming appointments and treatment plans.
    await prisma.encounter.createMany({
      data: Array.from({ length: 600 }, (_, i) => ({
        branch_id: ctx.branchId, patient_id: ids[(i * 31) % PATIENTS], provider_id: ctx.userId, created_by: ctx.userId, encounter_number: `ENC-PRF-${pad(i + 1, 5)}`,
        encounter_date: parseDate(dayOf(2025, i)), status: i % 6 === 5 ? ('cancelled' as const) : ('completed' as const),
      })),
    });
    await prisma.invoice.createMany({
      data: Array.from({ length: 400 }, (_, i) => ({
        organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: ids[(i * 47) % PATIENTS], invoice_date: parseDate(dayOf(2026, i)),
        created_by: ctx.userId, status: (['issued', 'partially_paid', 'overdue', 'paid'] as const)[i % 4], patient_balance: (i % 4) * 125.5, balance: (i % 4) * 125.5,
      })),
    });
    await prisma.appointment.createMany({
      data: Array.from({ length: 400 }, (_, i) => ({
        branch_id: ctx.branchId, patient_id: ids[(i * 53) % PATIENTS], provider_id: ctx.userId, created_by: ctx.userId, appointment_number: `APT-PRF-${pad(i + 1, 5)}`,
        date: parseDate(dayOf(2031, i)), start_time: '10:00', end_time: '10:30', duration: 30, status: i % 5 === 4 ? ('cancelled' as const) : ('scheduled' as const),
      })),
    });
    await prisma.treatmentPlan.createMany({
      data: Array.from({ length: 300 }, (_, i) => ({
        branch_id: ctx.branchId, patient_id: ids[(i * 59) % PATIENTS], provider_id: ctx.userId, plan_number: `TP-PRF-${pad(i + 1, 5)}`, title: 'Plan',
        status: (['presented', 'accepted', 'in_progress', 'completed', 'draft'] as const)[i % 5],
      })),
    });
    timings.seed = Math.round(performance.now() - seedStarted);
    // Fresh statistics, as the database would have after the rows arrived over time.
    await prisma.$executeRawUnsafe('ANALYZE');

    exportSegmentId = (
      await prisma.savedSegment.create({
        data: { organization_id: ctx.organizationId, name: 'Every woman', filters: { logic: 'AND', conditions: [{ field: 'gender', operator: 'eq', value: 'female' }] }, created_by: ctx.userId },
      })
    ).id;
    // One request first, so connection set-up is not part of a measurement.
    expect((await supertest(app).get('/api/v1/segments/options').set(auth.bearer(owner))).status).toBe(200);
  }, 600_000);

  afterAll(async () => {
    console.log(`024 segmentation performance (${PATIENTS} patients), ms: ${JSON.stringify(timings)}`);
    await db.disconnectDb();
  });

  it(`previews a three-condition segment within ${PREVIEW_LIMIT_MS} ms (SC-001)`, async () => {
    const filters = {
      logic: 'AND',
      conditions: [
        { field: 'gender', operator: 'eq', value: 'female' },
        { field: 'age', operator: 'gt', value: 30 },
        { field: 'last_visit_date', operator: 'more_than_days_ago', value: 180 },
      ],
    };
    const res = await timed('preview_three_conditions', () => preview(filters));
    expect(res.status).toBe(200);
    expect(res.body.data.count).toBeGreaterThan(0);
    expect(res.body.data.sample).toHaveLength(20);
    expect(timings.preview_three_conditions).toBeLessThanOrEqual(PREVIEW_LIMIT_MS);
  });

  it(`previews every active patient and a filter on the computed fields within ${PREVIEW_LIMIT_MS} ms`, async () => {
    const all = await timed('preview_no_condition', () => preview({ logic: 'AND', conditions: [] }));
    expect(all.status).toBe(200);
    expect(all.body.data.count).toBe(PATIENTS);

    const computed = {
      logic: 'OR',
      conditions: [
        { field: 'total_visits', operator: 'gte', value: 1 },
        { field: 'outstanding_balance', operator: 'gt', value: 0 },
        { field: 'has_upcoming_appointment', operator: 'eq', value: true },
        { field: 'has_open_treatment_plan', operator: 'eq', value: true },
        { field: 'tags', operator: 'contains', value: 'recall' },
      ],
    };
    const res = await timed('preview_computed_fields', () => preview(computed));
    expect(res.status).toBe(200);
    expect(res.body.data.count).toBeGreaterThan(0);
    expect(timings.preview_no_condition).toBeLessThanOrEqual(PREVIEW_LIMIT_MS);
    expect(timings.preview_computed_fields).toBeLessThanOrEqual(PREVIEW_LIMIT_MS);
  });

  it(`exports 10 000 patients within ${EXPORT_LIMIT_MS} ms (SC-005)`, async () => {
    const res = await timed('export_10000_rows', () =>
      supertest(app).post(`/api/v1/segments/${exportSegmentId}/export`).set(auth.bearer(owner)).buffer(true).parse(binary).send({})
    );
    expect(res.status).toBe(200);
    const text = (res.body as Buffer).subarray(3).toString('utf8');
    // No cell of this data holds a line break: one CRLF per record, the header first.
    expect(text.split('\r\n')).toHaveLength(PATIENTS / 2 + 1);
    expect(text).toContain('سارة');
    expect(timings.export_10000_rows).toBeLessThanOrEqual(EXPORT_LIMIT_MS);
  });

  // #618: the run leaves a record when it is asked to. A timing with no machine beside it cannot be compared to anything, so the
  // record carries the machine as well as the four numbers, and the workflow uploads it as an artifact.
  afterAll(() => {
    const target = process.env.PERF_RECORD_PATH;
    if (!target) return;
    const cpus = os.cpus();
    const record = {
      ran_at: new Date().toISOString(),
      machine: {
        // The variables GitHub actually sets. `RUNNER_NAME` is a per-run container id (`fv-az1234-567`) and `hostname` has the same
        // per-run problem, so neither identifies the machine - they identify the run. What makes two runs comparable is the CPU, the
        // memory and the OS, and those are the three that are always filled.
        os: process.env.RUNNER_OS ?? `${os.platform()} ${os.release()}`,
        arch: process.env.RUNNER_ARCH ?? os.arch(),
        runner_name: process.env.RUNNER_NAME ?? null,
        hostname: os.hostname(),
        cpu_model: cpus[0]?.model ?? null,
        cpu_count: cpus.length,
        total_memory_gb: Math.round(os.totalmem() / 1024 ** 3),
      },
      patients: PATIENTS,
      limits_ms: { preview: PREVIEW_LIMIT_MS, export: EXPORT_LIMIT_MS },
      timings_ms: timings,
    };
    fs.writeFileSync(target, `${JSON.stringify(record, null, 2)}\n`);
  });
});
