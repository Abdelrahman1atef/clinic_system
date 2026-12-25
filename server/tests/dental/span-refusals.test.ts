import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';

/**
 * A bar (`bar_attachment`) is implant-only and needs an implant among the teeth it covers, so on a chart of present
 * teeth two rules refuse it at once. The envelope used to collapse that into `errors.validation_error` carrying one
 * message per field, so the add-procedure dialog showed a banner that named nothing and one reason under one field
 * (owner report, 2026-12-25). Every refusal now travels, each with its own key and the tooth it applies to.
 */
describe('dental: span refusals', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  let encounterId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const encounter = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    encounterId = encounter.body.data.id as string;
  });
  afterAll(disconnectDb);

  it('answers both reasons for a bar on present teeth, each with its tooth, never the generic message', async () => {
    // The premise: the chart has the covered teeth, and both are present - what refused the bar.
    const chart = await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token));
    const teeth = (await request(app).get(`/api/v1/dental-charts/${chart.body.data.id}/teeth`).set(bearer(token))).body.data as { tooth_number: number; status: string }[];
    expect(teeth.filter((tooth) => tooth.tooth_number === 14 || tooth.tooth_number === 15).map((tooth) => tooth.status)).toEqual(['present', 'present']);

    const res = await request(app)
      .post(`/api/v1/encounters/${encounterId}/procedures`)
      .set(bearer(provider.token))
      .send({ name: 'Bar', unit_price: '500', tooth_number: 14, dental: { kind: 'bar_attachment', covered_teeth: [14, 15] } });

    expect(res.status).toBe(422);
    // A reader can act on the message; the bare key was the banner that said nothing.
    expect(res.body.message).not.toBe(msg('errors.validation_error'));
    expect(res.body.message).toBe(msg('dental.kind_not_allowed_on_state'));
    // Both reasons, in the rule's order, each naming the tooth it is about.
    // The state refusal names the covered tooth that refuses it; the missing implant is about the span, so it names none.
    expect(res.body.error).toEqual([
      { field: 'dental.covered_teeth', message: msg('dental.kind_not_allowed_on_state'), tooth_number: 14 },
      { field: 'dental.covered_teeth', message: msg('dental.span_needs_implant') },
    ]);
  });
});
