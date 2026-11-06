import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * Audit C4-20 (MVP v1.63.5 section 10 X1): an anonymised patient export is pseudonymised - every date of one file (JSON, CSV and FHIR alike) moves by the same
 * number of days, so the intervals a clinician reads survive and the exact days do not. An identified export keeps its dates.
 */
describe('clinical-exchange: dates in an anonymised export (C4-20)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let patientId: string;
  const FIRST = '2026-03-05T10:00:00.000Z';
  const SECOND = '2026-03-15T10:00:00.000Z';

  const exportOf = (query: string) => request(app).get(`/api/v1/patients/${patientId}/clinical-export?${query}`).set(bearer(ownerToken));
  const rowsOf = (body: unknown) => (Array.isArray(body) ? body : (body as { data: unknown[] }).data) as { diagnosed_at: string; tooth_fdi: number }[];

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-ANON-1', first_name: 'Dates', last_name: 'Shift', phone: '+966500009901' } })).id;
    // a patient made directly has no chart yet: GET answers 404 until one is created
    const chart = await request(app).post(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(ownerToken)).send({ chart_type: 'adult' });
    expect(chart.status).toBe(201);
    const teeth = await request(app).get(`/api/v1/dental-charts/${chart.body.data.id}/teeth`).set(bearer(ownerToken));
    const toothId = (n: number) => teeth.body.data.find((t: { tooth_number: number }) => t.tooth_number === n).id as string;
    for (const [tooth, at] of [[3, FIRST], [8, SECOND]] as const) {
      const made = await request(app).post(`/api/v1/teeth/${toothId(tooth)}/conditions`).set(bearer(ownerToken)).send({ condition: 'fracture', severity: 'mild' }); // a whole-tooth condition: an incisor has no occlusal surface
      if (made.status !== 201) throw new Error(`condition on tooth ${tooth}: ${made.status} ${JSON.stringify(made.body)}`);
      await prisma.toothCondition.update({ where: { id: made.body.data.id }, data: { diagnosed_at: new Date(at) } });
    }
  });
  afterAll(disconnectDb);

  it('an identified file keeps the dates as they are', async () => {
    const res = await exportOf('format=json&parts=chart&anonymise=false');
    expect(res.status).toBe(200);
    const dates = rowsOf(res.body).map((r) => r.diagnosed_at).sort();
    expect(dates).toEqual([FIRST, SECOND]);
  });

  it('an anonymised JSON file carries neither original date, and the ten days between the two conditions survive', async () => {
    const res = await exportOf('format=json&parts=chart&anonymise=true');
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('2026-03-05');
    expect(text).not.toContain('2026-03-15');
    const by = Object.fromEntries(rowsOf(res.body).map((r) => [r.tooth_fdi, Date.parse(r.diagnosed_at)]));
    expect(Object.keys(by)).toHaveLength(2);
    const [a, b] = Object.values(by);
    expect(Math.abs(a - b)).toBe(10 * 86_400_000);
  });

  it('an anonymised CSV file carries neither original date either', async () => {
    const res = await exportOf('format=csv&parts=chart&anonymise=true');
    expect(res.status).toBe(200);
    const text = res.text ?? Buffer.from(res.body as Buffer).toString('utf8');
    expect(text).not.toContain('2026-03-05');
    expect(text).not.toContain('2026-03-15');
    expect(text).toMatch(/\d{4}-\d{2}-\d{2}T/); // dates are there, moved
    // the download name carries no patient id either (C4-20 review); an identified file keeps naming its patient
    expect(res.headers['content-disposition']).not.toContain(patientId);
    const identified = await exportOf('format=csv&parts=chart&anonymise=false');
    expect(identified.status).toBe(200);
    // v1.63.16 (062 FR-040): the identified file is named by the file number (never the patient's UUID), the parts and the day
    expect(identified.headers['content-disposition']).toContain('clinical-export-P-ANON-1-chart-');
    expect(identified.headers['content-disposition']).not.toContain(patientId);
  });

  it('two anonymised files of the same patient are shifted independently (a file cannot be matched against another by its dates)', async () => {
    const shifts = new Set<number>();
    for (let i = 0; i < 6; i += 1) {
      const res = await exportOf('format=json&parts=chart&anonymise=true');
      shifts.add(Math.min(...rowsOf(res.body).map((r) => Date.parse(r.diagnosed_at))));
    }
    expect(shifts.size).toBeGreaterThan(1);
  });
});
