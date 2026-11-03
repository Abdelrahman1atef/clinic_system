import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedPerioContext, startExam, type PerioContext } from './fixtures';

/**
 * Audit F-019 (MVP v1.61.5 section 10 P14): a new periodontal exam no longer always defaults to Initial - with no type given it follows from the patient earlier
 * completed exams (first: Initial; after an Initial: Re-evaluation; after any other: Maintenance), and a type that is given always wins.
 */
describe('a new perio exam defaults to a type that follows from the earlier exams (F-019)', () => {
  let ctx: PerioContext;
  let seq = 0;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
  });
  afterAll(disconnectDb);

  const patient = async () => {
    seq += 1;
    return prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-PERIO-TYPE-${seq}`, first_name: 'Type', last_name: `${seq}`, phone: `+96650000${6000 + seq}` } });
  };
  const earlier = (patient_id: string, exam_type: 'initial' | 're_evaluation' | 'maintenance' | 'custom', exam_date: string, status: 'completed' | 'draft' = 'completed') =>
    prisma.perioExam.create({
      data: {
        branch_id: ctx.branchId, patient_id, examiner_id: ctx.doctorUserId, exam_date: new Date(exam_date), status, was_completed: status === 'completed',
        completed_at: status === 'completed' ? new Date(exam_date) : null, exam_type, exam_type_label: exam_type === 'custom' ? 'Pre-surgical' : null,
      },
    });
  const typeOfNext = async (patient_id: string, body: Record<string, unknown> = {}) => {
    const res = await startExam(app, ctx, patient_id, body);
    expect(res.status).toBe(201);
    return res.body.data.exam_type as string;
  };

  it('a patient with no exam gets Initial', async () => {
    expect(await typeOfNext((await patient()).id)).toBe('initial');
  });

  it('after a completed Initial the next is a Re-evaluation', async () => {
    const p = await patient();
    await earlier(p.id, 'initial', '2026-01-10');
    expect(await typeOfNext(p.id)).toBe('re_evaluation');
  });

  it('after a Re-evaluation, a Maintenance or a Custom exam the next is Maintenance - judged by the latest exam by date', async () => {
    for (const type of ['re_evaluation', 'maintenance', 'custom'] as const) {
      const p = await patient();
      await earlier(p.id, 'initial', '2025-06-01');
      await earlier(p.id, type, '2026-02-01');
      expect(await typeOfNext(p.id)).toBe('maintenance');
    }
  });

  it('a draft or a deleted earlier exam does not count', async () => {
    const p = await patient();
    await earlier(p.id, 'initial', '2026-01-10', 'draft');
    const gone = await earlier(p.id, 'initial', '2026-01-05');
    await prisma.perioExam.update({ where: { id: gone.id }, data: { deleted_at: new Date() } });
    expect(await typeOfNext(p.id)).toBe('initial'); // neither is a completed exam of this patient
  });

  it('a type that is given always wins', async () => {
    const p = await patient();
    await earlier(p.id, 'initial', '2026-01-10');
    expect(await typeOfNext(p.id, { exam_type: 'initial' })).toBe('initial');
  });
});
