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

  /** The day each tooth carries, read from an identified export: the pairing is the file's, not the array order's. */
  let seededOfTooth: Record<number, number> = {};

  /**
   * The one shift a file applied, **tooth by tooth**: each row's exported day minus the day that same tooth carries in an identified
   * export must be the same number, and it must not be zero. This is the property - "every date of a file moves by one random number of
   * days, never by none" - asserted exactly, instead of searching the serialised payload for the seed strings. A substring search cannot
   * tell an original date from a date that happens to read the same: the seeds are ten days apart and a -10 day shift reproduces one of
   * them, which made this file fail about one run in ninety (#198). Pairing by tooth rather than by sorted position also means a bug that
   * attached one condition's shifted day to the other tooth fails here - two sorted arrays are identical either way.
   */
  const shiftOf = (rows: { tooth_fdi: number; diagnosed_at: string }[]): number => {
    expect(rows).toHaveLength(2);
    const shifts = rows.map((row) => {
      expect(seededOfTooth[row.tooth_fdi]).toBeDefined();
      return Date.parse(row.diagnosed_at) - seededOfTooth[row.tooth_fdi];
    });
    expect(shifts[1]).toBe(shifts[0]);
    const shift = shifts[0];
    expect(shift).not.toBe(0);
    // The shift a file may apply is 1-180 days either way (anonymise.ts:49); the interval a clinician reads survives it.
    expect(Math.abs(shift)).toBeLessThanOrEqual(180 * 86_400_000);
    const seeded = rows.map((row) => seededOfTooth[row.tooth_fdi]).sort((a, b) => a - b);
    const out = rows.map((row) => Date.parse(row.diagnosed_at)).sort((a, b) => a - b);
    expect(out[1] - out[0]).toBe(seeded[1] - seeded[0]);
    return shift;
  };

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
    // The identified export is the pairing the anonymised files must preserve: tooth -> the day it carries.
    const identified = await exportOf('format=json&parts=chart&anonymise=false');
    expect(identified.status).toBe(200);
    seededOfTooth = Object.fromEntries(rowsOf(identified.body).map((r) => [r.tooth_fdi, Date.parse(r.diagnosed_at)]));
    expect(Object.keys(seededOfTooth)).toHaveLength(2);
  });
  afterAll(disconnectDb);

  it('an identified file keeps the dates as they are', async () => {
    const res = await exportOf('format=json&parts=chart&anonymise=false');
    expect(res.status).toBe(200);
    const dates = rowsOf(res.body).map((r) => r.diagnosed_at).sort();
    expect(dates).toEqual([FIRST, SECOND]);
  });

  it('an anonymised JSON file moves both dates by the same non-zero shift, and the ten days between them survive', async () => {
    const res = await exportOf('format=json&parts=chart&anonymise=true');
    expect(res.status).toBe(200);
    shiftOf(rowsOf(res.body));
  });

  it('an anonymised CSV file moves both dates by the same non-zero shift', async () => {
    const res = await exportOf('format=csv&parts=chart&anonymise=true');
    expect(res.status).toBe(200);
    const text = res.text ?? Buffer.from(res.body as Buffer).toString('utf8');
    expect(text).toMatch(/\d{4}-\d{2}-\d{2}T/); // dates are there, moved
    // Same property as the JSON file, read out of the CSV's own columns (located by header, so a column order change cannot pass).
    // `toCsv` (shared/csv.ts) joins its lines with CRLF and starts the file with a BOM, so a split on '\n' leaves a '\r' on the last
    // header cell and `indexOf('diagnosed_at')` answers -1 on a perfectly good export.
    const lines = text.replace(/^\ufeff/, '').trim().split(/\r?\n/);
    const header = lines[0].split(',').map((cell) => cell.trim());
    const fdiAt = header.indexOf('tooth_fdi');
    const dateAt = header.indexOf('diagnosed_at');
    expect(fdiAt).toBeGreaterThanOrEqual(0);
    expect(dateAt).toBeGreaterThanOrEqual(0);
    shiftOf(
      lines.slice(1).map((line) => {
        const cells = line.split(',');
        return { tooth_fdi: Number(cells[fdiAt].trim()), diagnosed_at: cells[dateAt].trim() };
      }),
    );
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
