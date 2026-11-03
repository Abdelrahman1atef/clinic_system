import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * Audit F-004 (finish plan D20, MVP v1.61.5 section 10 X2): the cohort export carries the chart and the periodontal content, always anonymised - a pseudonym per
 * patient (stable inside one file), the birth year only, the month of an event and never its day, no name or number - filtered by date range and exam type.
 */
describe('POST /clinical-exports/cohort carries the clinical content (F-004)', () => {
  let ctx: SeededContext;
  let ownerToken: string;

  const cohort = (body: Record<string, unknown>) =>
    request(app).post('/api/v1/clinical-exports/cohort').set(bearer(ownerToken)).send({ from: '2026-01-01', to: '2026-12-31', format: 'json', ...body });
  type Row = Record<string, unknown>;
  const rowsOf = (res: { body: { data?: unknown } & unknown }): Row[] => (Array.isArray(res.body) ? (res.body as Row[]) : ((res.body as { data: Row[] }).data ?? []));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    const doctor = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });

    const patient = (number: string, first: string, born: string, gender: 'male' | 'female') =>
      prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: number, first_name: first, last_name: 'Cohortson', phone: `+9665000${number.slice(-5)}`, date_of_birth: new Date(born), gender },
      });
    const sara = await patient('P-COH-00001', 'Sara', '1990-03-04', 'female');
    const omar = await patient('P-COH-00002', 'Omar', '1975-11-20', 'male');

    // A chart procedure comes from a visit or from an import (tooth_procedures_source_check); the test records them as imported.
    const imported = await prisma.clinicalImport.create({
      data: { patient_id: sara.id, branch_id: ctx.branchId, imported_by: doctor.id, file_name: 'cohort-test.json', format: 'fhir_r4', status: 'applied', items: [], applied_at: new Date() },
    });
    // Chart: Sara - a caries on tooth 3 (Universal) in March 2026 and a filling in April 2026; Omar - a fracture on tooth 30 in 2024 (outside the range).
    const chartOf = async (patient_id: string, teeth: number[]) => {
      const chart = await prisma.dentalChart.create({ data: { patient_id } });
      return Object.fromEntries(await Promise.all(teeth.map(async (n) => [n, await prisma.toothRecord.create({ data: { dental_chart_id: chart.id, tooth_number: n } })])));
    };
    const saraTeeth = await chartOf(sara.id, [3]);
    const omarTeeth = await chartOf(omar.id, [30]);
    await prisma.toothCondition.create({ data: { tooth_record_id: saraTeeth[3].id, condition: 'caries', severity: 'moderate', status: 'active', diagnosed_at: new Date('2026-03-15T09:30:00Z') } });
    await prisma.toothCondition.create({ data: { tooth_record_id: omarTeeth[30].id, condition: 'fracture', severity: 'moderate', status: 'active', diagnosed_at: new Date('2024-06-10T09:30:00Z') } });
    await prisma.toothProcedure.create({
      data: { tooth_record_id: saraTeeth[3].id, clinical_import_id: imported.id, kind: 'filling', surfaces: ['O'], performed_at: new Date('2026-04-02T10:00:00Z') },
    });

    // Perio: Sara - a completed initial exam (March 2026) and a completed maintenance exam (June 2026); Omar - a draft exam, never in a file.
    const exam = async (patient_id: string, exam_date: string, status: 'draft' | 'completed', exam_type: 'initial' | 'maintenance', pd: number) => {
      const created = await prisma.perioExam.create({
        data: { branch_id: ctx.branchId, patient_id, examiner_id: doctor.id, exam_date: new Date(exam_date), status, was_completed: status === 'completed', exam_type, summary: status === 'completed' ? { mean_pd: pd, bop_pct: 10 } : undefined },
      });
      const reading = await prisma.perioToothReading.create({ data: { perio_exam_id: created.id, tooth_number: 3, mobility: 1 } });
      await prisma.perioSite.create({ data: { tooth_reading_id: reading.id, site: 'mb', probing_depth: pd, gingival_margin: 1, bleeding: true } });
      return created;
    };
    await exam(sara.id, '2026-03-20', 'completed', 'initial', 4);
    await exam(sara.id, '2026-06-18', 'completed', 'maintenance', 3);
    await exam(omar.id, '2026-05-05', 'draft', 'initial', 5);
  });
  afterAll(disconnectDb);

  it('chart: one row per condition and procedure in the range, tooth in both notations, month only, nothing identifying', async () => {
    const res = await cohort({ kind: 'chart' });
    expect(res.status).toBe(200);
    const rows = rowsOf(res);
    expect(rows).toHaveLength(2); // Omar's 2024 fracture is outside the range
    expect(rows.map((r) => r.entry).sort()).toEqual(['condition', 'procedure']);
    const condition = rows.find((r) => r.entry === 'condition')!;
    expect(condition).toMatchObject({ name: 'caries', severity: 'moderate', status: 'active', month: '2026-03', birth_year: 1990, gender: 'female', tooth_fdi: 16, tooth_universal: '3' });
    expect(rows.find((r) => r.entry === 'procedure')).toMatchObject({ name: 'filling', surfaces: ['O'], month: '2026-04' });
    // One pseudonym for Sara's two rows, and no name, number, phone or exact date anywhere in the file.
    expect(new Set(rows.map((r) => r.patient_token)).size).toBe(1);
    const text = JSON.stringify(rows);
    for (const secret of ['Sara', 'Omar', 'Cohortson', 'P-COH', '+9665000', '1990-03', '2026-03-15', '2026-04-02']) expect(text).not.toContain(secret);
  });

  it('perio: one row per probed site of every completed exam in the range, a draft never', async () => {
    const rows = rowsOf(await cohort({ kind: 'perio' }));
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.exam_type).sort()).toEqual(['initial', 'maintenance']);
    expect(rows.find((r) => r.exam_type === 'initial')).toMatchObject({ month: '2026-03', tooth_fdi: 16, tooth_universal: '3', mobility: 1, site: 'mb', probing_depth: 4, recession: 1, bleeding: true, birth_year: 1990 });
    expect(new Set(rows.map((r) => r.patient_token)).size).toBe(1); // the same patient across both exams
    expect(JSON.stringify(rows)).not.toContain('2026-03-20');
  });

  it('perio: the exam type filter and the date range both apply', async () => {
    const maintenance = rowsOf(await cohort({ kind: 'perio', exam_type: 'maintenance' }));
    expect(maintenance).toHaveLength(1);
    expect(maintenance[0]).toMatchObject({ exam_type: 'maintenance', month: '2026-06', probing_depth: 3 });
    expect(rowsOf(await cohort({ kind: 'perio', from: '2026-04-01', to: '2026-12-31' }))).toHaveLength(1);
    expect(rowsOf(await cohort({ kind: 'perio', from: '2025-01-01', to: '2025-12-31' }))).toEqual([]);
    expect([400, 422]).toContain((await cohort({ kind: 'perio', exam_type: 'bogus' })).status);
  });

  it('stability: one row per completed exam with the figures stored at completion', async () => {
    const rows = rowsOf(await cohort({ kind: 'stability' }));
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.mean_pd).sort()).toEqual([3, 4]);
    expect(rows[0]).toHaveProperty('bop_pct', 10);
  });

  it('a new file gets new tokens (a pseudonym is never reused across files), and CSV carries the same columns', async () => {
    const first = rowsOf(await cohort({ kind: 'chart' }))[0].patient_token;
    const second = rowsOf(await cohort({ kind: 'chart' }))[0].patient_token;
    expect(first).not.toBe(second);
    const csv = await cohort({ kind: 'perio', format: 'csv' });
    const text = (csv.body instanceof Buffer ? csv.body : Buffer.from(csv.text, 'binary')).toString('utf8');
    expect(text.split('\n')[0]).toContain('patient_token');
    expect(text.split('\n')[0]).toContain('probing_depth');
    expect(text.split('\n')[0]).toContain('tooth_fdi');
  });

  /**
   * The range is the clinic's own calendar days (the organisation is in Asia/Riyadh, UTC+3): a page sends date-only from / to, so the last day must be whole
   * and the first day must start at the clinic's midnight - not 00:00 UTC.
   */
  describe('the range is read as the clinic days (Asia/Riyadh)', () => {
    const at = (iso: string) => new Date(iso);
    let toothRecordId: string;
    let importId: string;

    beforeAll(async () => {
      const patient = await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: 'P-COH-00009', first_name: 'Range', last_name: 'Tester', phone: '+966500009009', date_of_birth: new Date('1985-05-05'), gender: 'male' },
      });
      const chart = await prisma.dentalChart.create({ data: { patient_id: patient.id } });
      const doctor = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
      importId = (
        await prisma.clinicalImport.create({
          data: { patient_id: patient.id, branch_id: ctx.branchId, imported_by: doctor.id, file_name: 'range-test.json', format: 'fhir_r4', status: 'applied', items: [], applied_at: new Date() },
        })
      ).id;
      toothRecordId = (await prisma.toothRecord.create({ data: { dental_chart_id: chart.id, tooth_number: 8 } })).id;
      // Clinic days of February 2027 (UTC+3): 10 Feb 00:30 local = 9 Feb 21:30Z; 10 Feb 23:30 local = 10 Feb 20:30Z; 11 Feb 00:30 local = 10 Feb 21:30Z.
      const procedure = (performed_at: string, surfaces: string[]) => prisma.toothProcedure.create({ data: { tooth_record_id: toothRecordId, clinical_import_id: importId, kind: 'filling', surfaces, performed_at: at(performed_at) } });
      await procedure('2027-02-09T20:30:00Z', ['M']); // 9 Feb 23:30 local: the day before
      await procedure('2027-02-09T21:30:00Z', ['D']); // 10 Feb 00:30 local: the first minutes of the 10th
      await procedure('2027-02-10T20:30:00Z', ['B']); // 10 Feb 23:30 local: the last minutes of the 10th
      await procedure('2027-02-10T21:30:00Z', ['L']); // 11 Feb 00:30 local: the day after
    });

    const surfacesIn = async (from: string, to: string) =>
      rowsOf(await cohort({ kind: 'chart', from, to }))
        .filter((r) => r.entry === 'procedure')
        .map((r) => (r.surfaces as string[])[0])
        .sort();

    it('includes the whole last day (23:30 local) and leaves out the next local day (00:30), though both are before 00:00 UTC of the next day', async () => {
      expect(await surfacesIn('2027-02-10', '2027-02-10')).toEqual(['B', 'D']);
    });

    it('dates an event by its clinic month: 00:30 local on 1 March (28 February in UTC) is exported as March', async () => {
      await prisma.toothProcedure.create({ data: { tooth_record_id: toothRecordId, clinical_import_id: importId, kind: 'filling', surfaces: ['I'], performed_at: new Date('2027-02-28T21:30:00Z') } });
      const rows = rowsOf(await cohort({ kind: 'chart', from: '2027-03-01', to: '2027-03-01' })).filter((r) => r.entry === 'procedure');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ surfaces: ['I'], month: '2027-03' });
      // The 23:30 local procedure of 10 February (20:30Z the same UTC day) stays in February.
      const feb = rowsOf(await cohort({ kind: 'chart', from: '2027-02-10', to: '2027-02-10' })).filter((r) => r.entry === 'procedure');
      expect(feb.every((r) => r.month === '2027-02')).toBe(true);
    });

    it('starts the first day at the clinic midnight: 00:30 local on the first day is in, 23:30 local the day before is out', async () => {
      expect(await surfacesIn('2027-02-10', '2027-02-11')).toEqual(['B', 'D', 'L']);
      expect(await surfacesIn('2027-02-09', '2027-02-09')).toEqual(['M']);
    });

    it('from = to = the same day returns that day work (the page default is today to today)', async () => {
      expect(await surfacesIn('2027-02-09', '2027-02-10')).toEqual(['B', 'D', 'M']); // L (00:30 local on the 11th) is the next day
      expect(await surfacesIn('2027-02-11', '2027-02-11')).toEqual(['L']);
    });
  });
});
