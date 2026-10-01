import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

type Item = { id: string; type: string; date: string; ref: { entity_type: string; id: string } };
type Page = { items: Item[]; next_cursor: string | null; types: string[] };

/**
 * 021 US1 (FR-008; MVP v1.16 §7 rule 11, research R5): the patient timeline pages with a cursor across every
 * source — no fixed cap, stable when items of different sources share a timestamp.
 */
describe('GET /patients/:id/timeline — cursor paging', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  const appointmentIds: string[] = [];
  let expectedTotal = 0;

  const page = async (query: string): Promise<{ status: number; body: { data: Page } }> =>
    request(app).get(`/api/v1/patients/${patientId}/timeline${query}`).set(bearer(token));

  /** Follows `next_cursor` to the end; fails on a page that repeats the previous cursor. */
  const walk = async (limit: number, extra = '') => {
    const items: Item[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await page(`?limit=${limit}${extra}${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`);
      expect(res.status).toBe(200);
      const data = res.body.data;
      expect(data.items.length).toBeLessThanOrEqual(limit);
      expect(data.next_cursor).not.toBe(cursor);
      items.push(...data.items);
      cursor = data.next_cursor;
      if (cursor) expect(data.items).toHaveLength(limit);
      pages += 1;
      expect(pages).toBeLessThan(500);
    } while (cursor);
    return items;
  };

  const keyOf = (i: Item) => `${i.type}:${i.id}`;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-TL-1', first_name: 'Time', last_name: 'Line', phone: '+966500004001' } });
    patientId = patient.id;

    // 130 appointments over 65 days (two a day), plus five at the very same date and time.
    const rows = [];
    for (let i = 0; i < 130; i++) {
      const day = new Date(Date.UTC(2025, 0, 1 + Math.floor(i / 2)));
      rows.push({ day, start_time: i % 2 === 0 ? '09:00' : '14:30' });
    }
    for (let i = 0; i < 5; i++) rows.push({ day: new Date(Date.UTC(2025, 2, 1)), start_time: '09:00' });
    let n = 0;
    for (const row of rows) {
      const a = await prisma.appointment.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, appointment_number: `APT-TL-${++n}`, date: row.day, start_time: row.start_time,
          end_time: '23:00', duration: 30, status: 'completed', created_by: ctx.userId,
        },
      });
      appointmentIds.push(a.id);
    }

    // Other sources, several of them exactly on an appointment's time (2025-03-01 09:00) or on midnight.
    const tie = new Date('2025-03-01T09:00:00.000Z');
    const midnight = new Date('2025-03-02T00:00:00.000Z');
    for (let i = 0; i < 3; i++) {
      await prisma.encounter.create({
        data: { branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, encounter_number: `ENC-TL-${i}`, encounter_date: midnight, status: 'completed', created_by: ctx.userId },
      });
    }
    for (const at of [tie, tie, midnight, new Date('2025-02-10T10:11:12.345Z')]) {
      await prisma.auditLog.create({ data: { organization_id: ctx.organizationId, user_id: ctx.userId, action: 'update', entity_type: 'patient', entity_id: patientId, description: 'x', created_at: at } });
    }
    for (let i = 0; i < 3; i++) {
      await prisma.document.create({
        data: { branch_id: ctx.branchId, patient_id: patientId, uploaded_by: ctx.userId, file_name: `d${i}.pdf`, file_path: `p/${i}`, file_size: 1, mime_type: 'application/pdf', category: 'other', created_at: tie },
      });
    }
    for (let i = 0; i < 2; i++) {
      await prisma.treatmentPlan.create({ data: { branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, plan_number: `TP-TL-${i}`, title: `Plan ${i}`, created_at: tie } });
    }
    await prisma.perioExam.create({
      data: { branch_id: ctx.branchId, patient_id: patientId, examiner_id: ctx.userId, exam_date: new Date('2025-03-01T00:00:00.000Z'), status: 'completed', completed_at: tie, summary: { bop_pct: 10, sites_ge4: 1 } },
    });
    expectedTotal = rows.length + 3 + 4 + 3 + 2 + 1;
  });
  afterAll(disconnectDb);

  it('walks every item exactly once, newest first, across all sources — whatever the page size', async () => {
    const big = await walk(100);
    expect(big).toHaveLength(expectedTotal);
    expect(new Set(big.map(keyOf)).size).toBe(expectedTotal);
    for (let i = 1; i < big.length; i++) expect(big[i - 1].date >= big[i].date).toBe(true);

    const small = await walk(7);
    expect(small.map(keyOf)).toEqual(big.map(keyOf));

    // One at a time through the cluster of items sharing 2025-03-01 09:00.
    const first = big.findIndex((i) => i.date === '2025-03-01T09:00:00.000Z');
    const single: Item[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < first + 16; i++) {
      const res = await page(`?limit=1${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`);
      single.push(...res.body.data.items);
      cursor = res.body.data.next_cursor;
    }
    expect(single.map(keyOf)).toEqual(big.slice(0, first + 16).map(keyOf));
  });

  it('reaches more than 100 appointments, with each item carrying the appointment id', async () => {
    const first = await page('?types=appointment&limit=100');
    expect(first.body.data.items).toHaveLength(100);
    expect(first.body.data.next_cursor).toEqual(expect.any(String));
    const rest = await page(`?types=appointment&limit=100&before=${encodeURIComponent(first.body.data.next_cursor!)}`);
    expect(rest.body.data.items).toHaveLength(35);
    expect(rest.body.data.next_cursor).toBeNull();
    const all = [...first.body.data.items, ...rest.body.data.items];
    expect(all.every((i) => i.type === 'appointment' && i.id === i.ref.id)).toBe(true);
    expect(all.map((i) => i.id).sort()).toEqual([...appointmentIds].sort());
  });

  it('defaults to 50 items and keeps `take` as an alias of `limit`', async () => {
    const def = await page('');
    expect(def.body.data.items).toHaveLength(50);
    expect(def.body.data.next_cursor).toEqual(expect.any(String));
    expect(def.body.data.types).toEqual(expect.arrayContaining(['appointment', 'audit', 'encounter', 'document', 'treatment_plan', 'perio_exam']));
    const take = await page('?take=3');
    expect(take.status).toBe(200);
    expect(take.body.data.items).toHaveLength(3);
    expect(take.body.data.items.map(keyOf)).toEqual(def.body.data.items.slice(0, 3).map(keyOf));
  });

  it('answers next_cursor null when the last page is not full', async () => {
    const res = await page('?types=perio_exam,treatment_plan&limit=10');
    expect(res.body.data.items).toHaveLength(3);
    expect(res.body.data.next_cursor).toBeNull();
  });

  it('refuses a limit outside 1–100 and a malformed cursor', async () => {
    for (const query of ['?limit=0', '?limit=101', '?take=101', '?limit=abc', '?before=not-a-cursor', `?before=${Buffer.from('2025-01-01|appointment|x').toString('base64url')}`]) {
      expect({ query, status: (await page(query)).status }).toEqual({ query, status: 400 });
    }
  });
});
