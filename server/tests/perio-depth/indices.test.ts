import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { bearer } from '../setup/auth';
import { SITE_CODES } from '../../src/shared/perio';
import { saveTooth, seedPerioContext, startExam, type PerioContext } from '../perio/fixtures';

/**
 * 021 US9 (FR-058–FR-063, MVP v1.16 §10 P10–P14, research R18): the index and recession fields of a tooth save, the
 * implant-only rule, the exam's `indices`, the P11 summary and the exam type.
 */
describe('perio indices and records', () => {
  let ctx: PerioContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  const newExam = async (body: Record<string, unknown> = {}) => {
    const res = await startExam(app, ctx, ctx.patientId, body);
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  const getExam = (id: string) => request(app).get(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken));
  const putHeader = (id: string, body: Record<string, unknown>) =>
    request(app).put(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken)).send(body);
  const markImplant = (examId: string, tooth: number) =>
    prisma.perioToothReading.updateMany({ where: { perio_exam_id: examId, tooth_number: tooth }, data: { implant: true } });

  describe('PUT /perio-exams/:id/teeth/:toothNumber', () => {
    let examId: string;
    beforeEach(async () => {
      examId = await newExam();
    });

    it('saves the recession set and the site indices, and returns copied layers, Cairo types and recession', async () => {
      const res = await saveTooth(app, ctx.doctorToken, examId, 8, {
        phenotype: 'thin', ktw_b: 2, ktw_l: 15, miller_b: 1, miller_l: 4,
        cej_visible_b: true, cej_visible_l: false, step_b: true, step_l: null,
        notes: 'Abfraction on the buccal',
        sites: {
          mb: { probing_depth: 1, gingival_margin: -1, plaque: true, plaque_index: 2, gingival_index: 3 },
          b: { probing_depth: 1, gingival_margin: 3, plaque: false, plaque_index: 0, gingival_index: 0 },
          db: { probing_depth: 2, gingival_margin: -2 },
          ml: { probing_depth: 2, gingival_margin: 0 },
          l: { probing_depth: 2, gingival_margin: 1 },
          dl: { probing_depth: 6, gingival_margin: 1 },
        },
      });
      expect(res.status).toBe(200);
      const tooth = res.body.data.tooth;
      expect(tooth).toMatchObject({
        tooth_number: 8, implant: false, implant_status: null, phenotype: 'thin',
        ktw_b: 2, ktw_l: 15, miller_b: 1, miller_l: 4, cej_visible_b: true, cej_visible_l: false, step_b: true, step_l: null,
        notes: 'Abfraction on the buccal', copied_layers: [],
        // Rule P12, computed and never stored: buccal interproximal 0 -> RT1; lingual 7 > mid 3 -> RT3.
        cairo_b: 'RT1', cairo_l: 'RT3',
      });
      expect(tooth.sites.mb).toEqual({
        probing_depth: 1, gingival_margin: -1, bleeding: null, suppuration: false, attachment_level: 0,
        plaque: true, plaque_index: 2, gingival_index: 3, mpi: null, mbi: null, recession: 0,
      });
      expect(tooth.sites.b).toMatchObject({ plaque: false, plaque_index: 0, gingival_index: 0, recession: 3 });
      expect(tooth.sites.db).toMatchObject({ plaque: null, plaque_index: null, recession: 0 });

      // The stored values come back on the detail read.
      const detail = await getExam(examId);
      const read = detail.body.data.teeth.find((t: { tooth_number: number }) => t.tooth_number === 8);
      expect(read).toMatchObject({ phenotype: 'thin', ktw_l: 15, cairo_b: 'RT1', cairo_l: 'RT3' });
      expect(read.sites.mb).toMatchObject({ plaque: true, gingival_index: 3 });
    });

    it('keeps omitted fields, clears with null and leaves the 019 values alone', async () => {
      await saveTooth(app, ctx.doctorToken, examId, 3, {
        mobility: 1, ktw_b: 3, phenotype: 'thick',
        sites: { mb: { probing_depth: 4, bleeding: true, plaque: true, plaque_index: 1 } },
      });
      const res = await saveTooth(app, ctx.doctorToken, examId, 3, { ktw_b: null, sites: { mb: { plaque: null } } });
      expect(res.status).toBe(200);
      const tooth = res.body.data.tooth;
      expect(tooth).toMatchObject({ mobility: 1, ktw_b: null, phenotype: 'thick' });
      expect(tooth.sites.mb).toMatchObject({ probing_depth: 4, bleeding: true, plaque: null, plaque_index: 1 });
    });

    it.each([
      ['keratinised width 16', { ktw_b: 16 }],
      ['keratinised width -1', { ktw_l: -1 }],
      ['Miller class 0', { miller_b: 0 }],
      ['Miller class 5', { miller_l: 5 }],
      ['an unknown phenotype', { phenotype: 'very thin' }],
      ['an unknown implant status', { implant_status: 'failing' }],
      ['a CEJ flag that is not a boolean', { cej_visible_b: 'maybe' }],
      ['a step flag that is not a boolean', { step_l: 'maybe' }],
      ['plaque that is not a boolean', { sites: { mb: { plaque: 'some' } } }],
      ['plaque index 4', { sites: { mb: { plaque_index: 4 } } }],
      ['gingival index -1', { sites: { b: { gingival_index: -1 } } }],
      ['mPI 4', { sites: { db: { mpi: 4 } } }],
      ['mBI 1.5', { sites: { db: { mbi: 1.5 } } }],
    ])('rejects %s with 400', async (_label, body) => {
      expect((await saveTooth(app, ctx.doctorToken, examId, 3, body)).status).toBe(400);
    });

    it('accepts the range limits', async () => {
      const res = await saveTooth(app, ctx.doctorToken, examId, 3, {
        ktw_b: 0, ktw_l: 15, miller_b: 1, miller_l: 4,
        sites: { mb: { plaque_index: 0, gingival_index: 3 }, b: { plaque_index: 3, gingival_index: 0 } },
      });
      expect(res.status).toBe(200);
    });

    describe('implant-only fields (P13)', () => {
      it.each([
        ['an implant status', { implant_status: 'healthy' }, 'implant_status'],
        ['an mPI', { sites: { mb: { mpi: 1 } } }, 'sites.mb.mpi'],
        ['an mBI', { sites: { dl: { mbi: 0 } } }, 'sites.dl.mbi'],
      ])('refuses %s on a natural tooth with 422', async (_label, body, field) => {
        const res = await saveTooth(app, ctx.doctorToken, examId, 3, body);
        expect(res.status).toBe(422);
        expect(res.body.message).toBe('Only an implant takes this value');
        expect(res.body.error).toEqual([{ field, message: 'Only an implant takes this value' }]);
      });

      it('lets a natural tooth clear them (null) and an implant record them', async () => {
        expect((await saveTooth(app, ctx.doctorToken, examId, 3, { implant_status: null, sites: { mb: { mpi: null, mbi: null } } })).status).toBe(200);
        await markImplant(examId, 30);
        const res = await saveTooth(app, ctx.doctorToken, examId, 30, {
          implant_status: 'peri_implantitis',
          sites: { mb: { probing_depth: 6, mpi: 2, mbi: 3 }, b: { mpi: 0, mbi: 0 } },
        });
        expect(res.status).toBe(200);
        expect(res.body.data.tooth).toMatchObject({ implant: true, implant_status: 'peri_implantitis' });
        expect(res.body.data.tooth.sites.mb).toMatchObject({ mpi: 2, mbi: 3 });
      });
    });

    it('recomputes the exam index sets after each save (P10)', async () => {
      const indices = async () => (await getExam(examId)).body.data.indices;
      expect(await indices()).toEqual([]);
      await saveTooth(app, ctx.doctorToken, examId, 3, { sites: { mb: { plaque: false } } });
      expect(await indices()).toEqual(['plaque']);
      await saveTooth(app, ctx.doctorToken, examId, 14, { miller_l: 2 });
      await saveTooth(app, ctx.doctorToken, examId, 4, { sites: { b: { gingival_index: 1 } } });
      expect(await indices()).toEqual(['plaque', 'pi_gi', 'recession']);
      await markImplant(examId, 30);
      await saveTooth(app, ctx.doctorToken, examId, 30, { sites: { b: { mbi: 1 } } });
      expect(await indices()).toEqual(['plaque', 'pi_gi', 'implant_indices', 'recession']);
      // Clearing the only plaque value drops the set; skipping a tooth keeps its values (and the set).
      await saveTooth(app, ctx.doctorToken, examId, 3, { sites: { mb: { plaque: null } } });
      await saveTooth(app, ctx.doctorToken, examId, 14, { skipped: true });
      expect(await indices()).toEqual(['pi_gi', 'implant_indices', 'recession']);
    });

    it('records the new fields in the tooth save audit entry', async () => {
      const res = await saveTooth(app, ctx.doctorToken, examId, 5, { ktw_b: 4, sites: { mb: { plaque: true, gingival_index: 2 } } });
      const reading = await prisma.perioToothReading.findFirstOrThrow({ where: { perio_exam_id: examId, tooth_number: 5 } });
      expect(res.status).toBe(200);
      const entry = await waitForAudit({ action: 'update', entity_type: 'perio_tooth_reading', entity_id: reading.id });
      expect(entry.changes).toEqual({
        ktw_b: { before: null, after: 4 },
        'sites.mb.plaque': { before: null, after: true },
        'sites.mb.gingival_index': { before: null, after: 2 },
      });
    });
  });

  describe('summary (P11)', () => {
    it('reads plaque on 30 of 120 sites as 25 %, live on the draft and fixed on completion', async () => {
      const examId = await newExam();
      // 20 teeth x 6 sites: the first 30 sites in order have plaque, the other 90 none.
      for (let tooth = 1; tooth <= 20; tooth += 1) {
        const sites = Object.fromEntries(SITE_CODES.map((code, s) => [code, { plaque: (tooth - 1) * 6 + s < 30 }]));
        expect((await saveTooth(app, ctx.doctorToken, examId, tooth, { sites })).status).toBe(200);
      }
      await saveTooth(app, ctx.doctorToken, examId, 21, {
        sites: { mb: { probing_depth: 3, gingival_margin: 2, plaque_index: 1, gingival_index: 2 }, b: { probing_depth: 2, gingival_margin: 0, plaque_index: 2, gingival_index: 1 } },
      });

      const draft = await getExam(examId);
      expect(draft.body.data.summary).toMatchObject({ live: true, plaque_pct: 25, mean_pi: 1.5, mean_gi: 1.5, recession_sites: 1, mean_mpi: null });

      const done = await request(app).post(`/api/v1/perio-exams/${examId}/complete`).set(bearer(ctx.doctorToken));
      expect(done.status).toBe(200);
      expect(done.body.data.summary).toEqual({
        bop_pct: 0, mean_pd: 2.5, mean_cal: 3.5, sites_ge4: 0, sites_ge6: 0, mobile_teeth: 0, furcation_teeth: 0,
        measured_teeth: 1, measured_sites: 2,
        plaque_pct: 25, mean_pi: 1.5, mean_gi: 1.5, mean_mpi: null, mean_mbi: null, recession_sites: 1,
      });
      const rows = await request(app).get(`/api/v1/patients/${ctx.patientId}/perio-exams`).set(bearer(ctx.doctorToken));
      expect(rows.body.data.find((r: { id: string }) => r.id === examId).summary.plaque_pct).toBe(25);
    });

    it('keeps the values of rows a user hides and fixes them in the summary', async () => {
      // Hiding a row is a client preference only: the values stay stored and count.
      const examId = await newExam();
      await saveTooth(app, ctx.doctorToken, examId, 3, { sites: { mb: { plaque: true }, b: { plaque: false } } });
      const done = await request(app).post(`/api/v1/perio-exams/${examId}/complete`).set(bearer(ctx.doctorToken));
      expect(done.body.data.summary.plaque_pct).toBe(50);
      expect(done.body.data.indices).toEqual(['plaque']);
      expect(done.body.data.teeth.find((t: { tooth_number: number }) => t.tooth_number === 3).sites.mb.plaque).toBe(true);
    });
  });

  describe('exam type (P14)', () => {
    it('starts an initial exam by default for a patient with no completed exam and takes a type on start', async () => {
      // Audit F-019: the default follows the patient's earlier completed exams, so this check uses a patient who has none.
      const fresh = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-PERIO-IDX-FRESH', first_name: 'Fresh', last_name: 'Patient', phone: '+966500007701' } });
      const started = await startExam(app, ctx, fresh.id);
      expect(started.status).toBe(201);
      const plain = await getExam(started.body.data.id as string);
      expect(plain.body.data).toMatchObject({ exam_type: 'initial', exam_type_label: null, indices: [] });
      const typed = await getExam(await newExam({ exam_type: 're_evaluation' }));
      expect(typed.body.data).toMatchObject({ exam_type: 're_evaluation', exam_type_label: null });
    });

    it('needs a label for a custom type, and drops the label of any other type', async () => {
      const examId = await newExam();
      const missing = await putHeader(examId, { exam_type: 'custom' });
      expect(missing.status).toBe(422);
      expect(missing.body.message).toBe('A custom exam type needs a label');
      expect(missing.body.error).toEqual([{ field: 'exam_type_label', message: 'A custom exam type needs a label' }]);
      expect((await putHeader(examId, { exam_type: 'custom', exam_type_label: '   ' })).status).toBe(422);

      const custom = await putHeader(examId, { exam_type: 'custom', exam_type_label: '  Pre-surgical  ' });
      expect(custom.status).toBe(200);
      expect(custom.body.data).toMatchObject({ exam_type: 'custom', exam_type_label: 'Pre-surgical' });
      // The label alone can change while the type stays custom; clearing it is refused.
      expect((await putHeader(examId, { exam_type_label: 'Before surgery' })).body.data.exam_type_label).toBe('Before surgery');
      expect((await putHeader(examId, { exam_type_label: null })).status).toBe(422);

      const other = await putHeader(examId, { exam_type: 'maintenance', exam_type_label: 'ignored' });
      expect(other.status).toBe(200);
      expect(other.body.data).toMatchObject({ exam_type: 'maintenance', exam_type_label: null });
    });

    it.each([
      ['an unknown type', { exam_type: 'weekly' }],
      ['a label over 60 characters', { exam_type: 'custom', exam_type_label: 'x'.repeat(61) }],
    ])('rejects %s with 400', async (_label, body) => {
      expect((await putHeader(await newExam(), body)).status).toBe(400);
    });

    it('names the type in the exam list and the timeline', async () => {
      const examId = await newExam({ exam_type: 're_evaluation' });
      await request(app).post(`/api/v1/perio-exams/${examId}/complete`).set(bearer(ctx.doctorToken));
      const rows = await request(app).get(`/api/v1/patients/${ctx.patientId}/perio-exams`).set(bearer(ctx.doctorToken));
      expect(rows.body.data.find((r: { id: string }) => r.id === examId)).toMatchObject({
        exam_type: 're_evaluation', exam_type_label: null, indices: [],
      });
      const timeline = await request(app).get(`/api/v1/patients/${ctx.patientId}/timeline?types=perio_exam`).set(bearer(ctx.doctorToken));
      const item = timeline.body.data.items.find((i: { ref: { id: string } }) => i.ref.id === examId);
      expect(item.title_params).toMatchObject({ exam_type: 're_evaluation', exam_type_label: null });
    });

    it('records a type change in the exam audit entry', async () => {
      const examId = await newExam({ exam_type: 'initial' });
      await putHeader(examId, { exam_type: 'custom', exam_type_label: 'Splint review' });
      const entry = await waitForAudit({ action: 'update', entity_type: 'perio_exam', entity_id: examId });
      expect(entry.changes).toMatchObject({
        exam_type: { before: 'initial', after: 'custom' },
        exam_type_label: { before: null, after: 'Splint review' },
      });
    });
  });
});
