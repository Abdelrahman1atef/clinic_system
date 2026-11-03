import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { saveTooth, seedPerioContext, startExam, type PerioContext } from '../perio/fixtures';

/**
 * Audit CLN-05 (finish plan D12, MVP v1.61.4 §10 P19): bleeding is "not recorded" until it is entered, and "health" / "gingivitis" are suggested only when
 * bleeding was recorded (yes or no) on every probed site.
 */
describe('perio bleeding is not recorded until entered (D12)', () => {
  let ctx: PerioContext;
  let seq = 0;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
  });
  afterAll(disconnectDb);

  const complete = (id: string) => request(app).post(`/api/v1/perio-exams/${id}/complete`).set(bearer(ctx.doctorToken));
  const suggestion = async (id: string) => (await request(app).get(`/api/v1/perio-exams/${id}/assessment`).set(bearer(ctx.doctorToken))).body.data.suggested as { diagnosis: string | null; missing: string[] };

  /** Six teeth, one shallow probed site each (health-like depths); `bleeding` is sent for the first `recordedTeeth` of them. */
  const examWith = async (bleeding: boolean | undefined, recordedTeeth = 6) => {
    seq += 1;
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-PERIO-BLEED-${seq}`, first_name: 'Bleed', last_name: `${seq}`, phone: `+96650000${4000 + seq}` } });
    const id = (await startExam(app, ctx, patient.id)).body.data.id as string;
    const teeth = [1, 2, 3, 5, 6, 7];
    for (const [index, tooth] of teeth.entries()) {
      const site: Record<string, unknown> = { probing_depth: 1, gingival_margin: 0 }; // 1 mm: an interdental CAL of 2 mm or more would be periodontitis
      if (bleeding !== undefined && index < recordedTeeth) site.bleeding = bleeding;
      await saveTooth(app, ctx.doctorToken, id, tooth, { sites: { mb: site } });
    }
    return id;
  };

  it('a site with no bleeding entered reads back as null, not false; null clears a recorded value', async () => {
    const id = await examWith(undefined);
    const tooth = (await request(app).get(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken))).body.data.teeth.find((t: { tooth_number: number }) => t.tooth_number === 1);
    expect(tooth.sites.mb.bleeding).toBeNull();
    const recorded = await saveTooth(app, ctx.doctorToken, id, 1, { sites: { mb: { bleeding: false } } });
    expect(recorded.body.data.tooth.sites.mb.bleeding).toBe(false);
    const cleared = await saveTooth(app, ctx.doctorToken, id, 1, { sites: { mb: { bleeding: null } } });
    expect(cleared.body.data.tooth.sites.mb.bleeding).toBeNull();
  });

  it('with no bleeding entered, health is not suggested and the missing input is named', async () => {
    const id = await examWith(undefined);
    await complete(id);
    expect(await suggestion(id)).toMatchObject({ diagnosis: null, missing: ['bleeding'] });
  });

  it('with bleeding recorded on only some probed sites, health is still not suggested', async () => {
    const id = await examWith(false, 3);
    await complete(id);
    expect(await suggestion(id)).toMatchObject({ diagnosis: null, missing: ['bleeding'] });
  });

  it('with "no bleeding" recorded on every probed site, health is suggested', async () => {
    const id = await examWith(false);
    await complete(id);
    expect(await suggestion(id)).toMatchObject({ diagnosis: 'health', missing: [] });
  });

  it('with bleeding recorded on every probed site and 10 % or more bleeding, gingivitis is suggested', async () => {
    const id = await examWith(true);
    await complete(id);
    expect(await suggestion(id)).toMatchObject({ diagnosis: 'gingivitis', missing: [] });
  });
});
