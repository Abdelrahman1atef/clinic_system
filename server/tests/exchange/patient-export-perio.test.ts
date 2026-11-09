import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * 062 FR-040 (tranche 5): the patient's clinical export sends `parts` and the flat file (JSON / CSV / XLSX rows) carries the periodontal part too - one row per saved site, the tooth in both
 * notations - next to the chart rows, and a CSV keeps the columns of every kind of row (a condition has `condition`, a procedure `kind`, a site `probing_depth`).
 */
describe('GET /patients/:id/clinical-export carries the perio part (062 FR-040)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let patientId: string;
  type Row = Record<string, unknown>;
  const rowsOf = (res: { body: unknown }): Row[] => (Array.isArray(res.body) ? (res.body as Row[]) : ((res.body as { data: Row[] }).data ?? []));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    const doctor = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-PERIO-1', first_name: 'Perio', last_name: 'Patient', phone: '+966500009922' } })).id;
    const chart = await prisma.dentalChart.create({ data: { patient_id: patientId } });
    const tooth = await prisma.toothRecord.create({ data: { dental_chart_id: chart.id, tooth_number: 3 } });
    await prisma.toothCondition.create({ data: { tooth_record_id: tooth.id, condition: 'caries', severity: 'moderate', status: 'active', diagnosed_at: new Date('2026-03-15T09:30:00Z') } });
    const exam = await prisma.perioExam.create({
      data: { branch_id: ctx.branchId, patient_id: patientId, examiner_id: doctor.id, exam_date: new Date('2026-03-20'), status: 'completed', was_completed: true, exam_type: 'initial' },
    });
    const reading = await prisma.perioToothReading.create({ data: { perio_exam_id: exam.id, tooth_number: 3, mobility: 1 } });
    await prisma.perioSite.create({ data: { tooth_reading_id: reading.id, site: 'mb', probing_depth: 4, gingival_margin: 1, bleeding: true } });
  });
  afterAll(disconnectDb);

  const exportOf = (parts: string, format: 'json' | 'csv') =>
    request(app).get(`/api/v1/patients/${patientId}/clinical-export?format=${format}&parts=${parts}&anonymise=false`).set(bearer(ownerToken));

  it('parts=perio gives one row per saved site', async () => {
    const res = await exportOf('perio', 'json');
    expect(res.status).toBe(200);
    const rows = rowsOf(res);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ patient_number: 'P-PERIO-1', site: 'mb', probing_depth: 4, recession: 1, bleeding: true, mobility: 1 });
    expect(String(rows[0].exam_date)).toMatch(/^2026-03-20/);
  });

  it('parts=chart does not carry the perio rows; parts=chart,perio carries both', async () => {
    expect(rowsOf(await exportOf('chart', 'json')).some((r) => 'probing_depth' in r)).toBe(false);
    const both = rowsOf(await exportOf('chart,perio', 'json'));
    expect(both.some((r) => 'condition' in r)).toBe(true);
    expect(both.some((r) => 'probing_depth' in r)).toBe(true);
  });

  it('the CSV keeps the columns of every kind of row', async () => {
    const res = await exportOf('chart,perio', 'csv');
    expect(res.status).toBe(200);
    const header = String(res.text).replace(/^﻿/, '').split('\r\n')[0].split(',');
    expect(header).toEqual(expect.arrayContaining(['condition', 'probing_depth', 'site', 'exam_date']));
  });
});
