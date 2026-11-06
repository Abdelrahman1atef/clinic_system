import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { bearer } from '../setup/auth';
import { toothInBothNotations } from '../../src/shared/teeth';
import { saveTooth, seedPerioContext, startExam, type PerioContext } from './fixtures';

/** 019 US1 (FR-003, FR-004, FR-006, P3, P4, R4): saving one tooth and its sites. */
describe('PUT /perio-exams/:id/teeth/:toothNumber', () => {
  let ctx: PerioContext;
  let examId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  beforeEach(async () => {
    const started = await startExam(app, ctx);
    examId = started.body.data.id;
  });

  it('saves a tooth with sites; null clears a value and omitted fields stay', async () => {
    const first = await saveTooth(app, ctx.doctorToken, examId, 3, {
      mobility: 1,
      furcation: { b: 2, m: null, d: 1 },
      notes: 'sensitive',
      sites: {
        mb: { probing_depth: 4, gingival_margin: 1, bleeding: true, suppuration: false },
        b: { probing_depth: 3 },
      },
    });
    expect(first.status).toBe(200);
    expect(first.body.message).toBe('Tooth saved');
    expect(first.body.data.overwritten).toBe(false);
    const tooth = first.body.data.tooth;
    expect(tooth).toMatchObject({ tooth_number: 3, mobility: 1, notes: 'sensitive', furcation: { b: 2, l: null, m: null, d: 1 } });
    expect(tooth.sites.mb).toEqual({
      probing_depth: 4, gingival_margin: 1, bleeding: true, suppuration: false, attachment_level: 5,
      plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: 1,
    });
    expect(tooth.sites.b).toMatchObject({ probing_depth: 3, gingival_margin: null, bleeding: null, attachment_level: null }) // CLN-05 (D12): not entered = not recorded;
    expect(tooth.sites.db).toBeUndefined();

    const second = await saveTooth(app, ctx.doctorToken, examId, 3, {
      mobility: null,
      sites: { mb: { gingival_margin: null }, b: { bleeding: true } },
    });
    const after = second.body.data.tooth;
    expect(after.mobility).toBeNull();
    expect(after.notes).toBe('sensitive');
    expect(after.furcation.b).toBe(2);
    expect(after.sites.mb).toMatchObject({ probing_depth: 4, gingival_margin: null, bleeding: true, attachment_level: null });
    expect(after.sites.b).toMatchObject({ probing_depth: 3, bleeding: true });
  });

  it('lets assistants save and refuses receptionists', async () => {
    expect((await saveTooth(app, ctx.assistantToken, examId, 9, { mobility: 2 })).status).toBe(200);
    expect((await saveTooth(app, ctx.receptionistToken, examId, 9, { mobility: 2 })).status).toBe(403);
  });

  it.each([
    ['probing depth 16', { sites: { mb: { probing_depth: 16 } } }],
    ['probing depth -1', { sites: { mb: { probing_depth: -1 } } }],
    ['margin -6', { sites: { mb: { gingival_margin: -6 } } }],
    ['margin 11', { sites: { mb: { gingival_margin: 11 } } }],
    ['furcation grade 4', { furcation: { b: 4 } }],
    ['mobility 4', { mobility: 4 }],
    ['an unknown site', { sites: { xx: { probing_depth: 3 } } }],
    ['notes over 500 characters', { notes: 'x'.repeat(501) }],
    ['a malformed expected_updated_at', { expected_updated_at: 'yesterday' }],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await saveTooth(app, ctx.doctorToken, examId, 3, body);
    expect(res.status).toBe(400);
  });

  it('accepts the range limits', async () => {
    const res = await saveTooth(app, ctx.doctorToken, examId, 3, {
      mobility: 3,
      furcation: { b: 3 },
      sites: { mb: { probing_depth: 15, gingival_margin: 10 }, b: { probing_depth: 0, gingival_margin: -5 } },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.tooth.sites.b.attachment_level).toBe(-5);
  });

  describe('furcation entrances (P3)', () => {
    it('refuses furcation.l on an upper molar', async () => {
      const res = await saveTooth(app, ctx.doctorToken, examId, 3, { furcation: { l: 1 } });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(`Tooth ${toothInBothNotations(3)} has no l furcation entrance`);
    });

    it('refuses furcation.m on a lower molar and any furcation on tooth 8', async () => {
      expect((await saveTooth(app, ctx.doctorToken, examId, 19, { furcation: { m: 1 } })).status).toBe(400);
      expect((await saveTooth(app, ctx.doctorToken, examId, 8, { furcation: { b: 1 } })).status).toBe(400);
      expect((await saveTooth(app, ctx.doctorToken, examId, 19, { furcation: { l: 2 } })).status).toBe(200);
      expect((await saveTooth(app, ctx.doctorToken, examId, 5, { furcation: { m: 1, d: 2 } })).status).toBe(200);
    });

    it('allows clearing (null) on any tooth', async () => {
      expect((await saveTooth(app, ctx.doctorToken, examId, 8, { furcation: { b: null } })).status).toBe(200);
    });

    it('refuses any furcation on a tooth flagged implant', async () => {
      await prisma.perioToothReading.updateMany({ where: { perio_exam_id: examId, tooth_number: 30 }, data: { implant: true } });
      const res = await saveTooth(app, ctx.doctorToken, examId, 30, { furcation: { b: 1 } });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(`Tooth ${toothInBothNotations(30)} has no b furcation entrance`);
      expect((await saveTooth(app, ctx.doctorToken, examId, 30, { sites: { mb: { probing_depth: 3 } } })).status).toBe(200);
    });
  });

  it('answers 404 for a tooth outside 1-32 and for an unknown exam', async () => {
    const res = await saveTooth(app, ctx.doctorToken, examId, 33, { mobility: 1 });
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Tooth not found (use 1 to 32)');
    expect((await saveTooth(app, ctx.doctorToken, examId, 0, { mobility: 1 })).status).toBe(404);
    expect((await saveTooth(app, ctx.doctorToken, '00000000-0000-4000-8000-000000000000', 3, { mobility: 1 })).status).toBe(404);
  });

  it('answers 409 once the exam is completed', async () => {
    await request(app).post(`/api/v1/perio-exams/${examId}/complete`).set(bearer(ctx.doctorToken));
    const res = await saveTooth(app, ctx.doctorToken, examId, 3, { mobility: 1 });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe('This periodontal exam is completed and cannot be changed');
  });

  it('flags a stale expected_updated_at as overwritten and still saves', async () => {
    const first = await saveTooth(app, ctx.doctorToken, examId, 3, { sites: { mb: { probing_depth: 4 } } });
    const stamp = first.body.data.tooth.updated_at;

    const fresh = await saveTooth(app, ctx.doctorToken, examId, 3, { mobility: 1, expected_updated_at: stamp });
    expect(fresh.body.data.overwritten).toBe(false);

    const stale = await saveTooth(app, ctx.doctorToken, examId, 3, { sites: { mb: { probing_depth: 7 } }, expected_updated_at: stamp });
    expect(stale.status).toBe(200);
    expect(stale.body.data.overwritten).toBe(true);
    expect(stale.body.data.tooth.sites.mb.probing_depth).toBe(7);
  });

  it('records one update perio_tooth_reading audit entry with a site-level diff', async () => {
    await saveTooth(app, ctx.doctorToken, examId, 3, { mobility: 1, sites: { mb: { probing_depth: 4, bleeding: true } } });
    const reading = await prisma.perioToothReading.findFirstOrThrow({ where: { perio_exam_id: examId, tooth_number: 3 } });
    const first = await waitForAudit({ action: 'update', entity_type: 'perio_tooth_reading', entity_id: reading.id });
    expect(first.description).toBe(`perio:${examId}`);
    expect(first.user_id).toBe(ctx.doctorUserId);
    expect(first.changes).toEqual({
      mobility: { before: null, after: 1 },
      'sites.mb.probing_depth': { before: null, after: 4 },
      'sites.mb.bleeding': { before: null, after: true },
    });

    await saveTooth(app, ctx.doctorToken, examId, 3, { sites: { mb: { probing_depth: 6 } } });
    let entries: Awaited<ReturnType<typeof prisma.auditLog.findMany>> = [];
    for (let attempt = 0; attempt < 40 && entries.length < 2; attempt += 1) {
      entries = await prisma.auditLog.findMany({
        where: { action: 'update', entity_type: 'perio_tooth_reading', entity_id: reading.id },
        orderBy: { created_at: 'asc' },
      });
      if (entries.length < 2) await new Promise((r) => setTimeout(r, 50));
    }
    expect(entries).toHaveLength(2);
    expect(entries[1].changes).toEqual({ 'sites.mb.probing_depth': { before: 4, after: 6 } });
  });
});
