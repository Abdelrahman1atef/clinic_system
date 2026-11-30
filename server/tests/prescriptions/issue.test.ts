import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { yearlySequenceName } from '../../src/shared/sequence';
import { CODE_ALPHABET } from '../../src/modules/prescription/prescription.constants';
import { API, createDraft, createVisit, draftWith, drugOf, issue, seedRxContext, today, type RxContext, endRunningCourses } from './fixtures';

/**
 * 053 (MVP v1.51 §28 RX3, RX7, RX8, §21 Prescriptions 1, 9, 15): issuing — the licensed provider only, the yearly number and
 * the code after the compare-and-set (two tabs: one number), the snapshots, immutability.
 */
describe('issuing a prescription', () => {
  let ctx: RxContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app);
    await startAudit();
  });
  // Each case starts with no running course of the shared patient (RX9 duplicate-course warning).
  beforeEach(() => endRunningCourses(ctx));
  afterAll(disconnectDb);

  it('numbers it RX-YYYY-NNNNN (the clinic\'s year), gives it a code and copies what the print needs', async () => {
    await prisma.patient.update({ where: { id: ctx.patientId }, data: { allergies: ['Latex / اللاتكس'] } });
    const { draft } = await draftWith(app, ctx);
    const res = await issue(app, ctx.doctorToken, draft.id);
    expect(res.status).toBe(200);
    const year = today().slice(0, 4);
    expect(res.body.data).toMatchObject({ status: 'issued', number: `RX-${year}-00001`, allergies_snapshot: ['Latex / اللاتكس'], payment_route: 'cash' });
    expect(res.body.data.verification_code).toMatch(new RegExp(`^[${CODE_ALPHABET}]{8}$`));
    expect(res.body.data.patient_age_months).toBeGreaterThan(12 * 30);
    expect(res.body.data.prescriber_snapshot).toMatchObject({ license_number: 'SCFHS-12345', specialty: 'General dentistry' });
    expect(res.body.data.prescriber).toMatchObject({ id: ctx.doctorUserId });
    expect(res.body.data.safety_acknowledgements).toMatchObject({ acknowledged: [], reason: null });
    const entry = await waitForAudit({ entity_type: 'prescription', action: 'update', entity_id: draft.id });
    expect(JSON.stringify(entry.changes)).toContain(`RX-${year}-00001`);
  });

  it('takes the year of the issue in the clinic\'s time zone (§21 Prescriptions 15)', () => {
    // 22:30 UTC on 31 December is already the next year in Riyadh.
    expect(yearlySequenceName('prescription', new Date('2026-12-31T22:30:00.000Z'), 'Asia/Riyadh')).toBe('prescription:2027');
    expect(yearlySequenceName('prescription', new Date('2026-12-31T20:30:00.000Z'), 'Asia/Riyadh')).toBe('prescription:2026');
  });

  it('reprints the selected stamp from the issue snapshot after deleting the saved stamp', async () => {
    const img = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWfQAAAAASUVORK5CYII=', 'base64');
    const path = `${API}/users/me/document-assets/stamp`;
    expect((await request(app).put(path).set(bearer(ctx.doctorToken)).attach('file', img, 'stamp.png')).status).toBe(200);
    const { draft } = await draftWith(app, ctx);
    const issued = await request(app).post(`${API}/prescriptions/${draft.id}/issue`).set(bearer(ctx.doctorToken))
      .send({ use_stamp: true, acknowledged: [], expected_updated_at: draft.updated_at });
    expect(issued.status).toBe(200);
    const snapshot = { signature: null, stamp: `data:image/png;base64,${img.toString('base64')}` };
    expect(issued.body.data.prescriber_snapshot.assets).toEqual(snapshot);
    expect((await request(app).delete(path).set(bearer(ctx.doctorToken))).status).toBe(200);
    const read = await request(app).get(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.doctorToken));
    expect(read.body.data.prescriber_snapshot.assets).toEqual(snapshot);
  });

  it('two tabs issue the same draft: one wins with one number, the other gets 409 stale_update (§21 Prescriptions 1)', async () => {
    const { draft } = await draftWith(app, ctx, 'paracetamol-500-tablet');
    const [a, b] = await Promise.all([issue(app, ctx.doctorToken, draft.id), issue(app, ctx.doctorToken, draft.id)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect([msg('prescription.stale_update'), msg('prescription.not_draft')]).toContain(loser.body.message);
    // No number was taken by the losing tab: the next prescription follows on (the winner's course ended first — RX9).
    await endRunningCourses(ctx);
    const { draft: next } = await draftWith(app, ctx, 'paracetamol-500-tablet');
    const issued = await issue(app, ctx.doctorToken, next.id);
    const winner = a.status === 200 ? a : b;
    const n = (number: string) => Number(number.slice(-5));
    expect(n(issued.body.data.number)).toBe(n(winner.body.data.number) + 1);
  });

  it('refuses a provider without a licence number (403 license_required) but keeps the draft (§21 Prescriptions 9)', async () => {
    const visit = await createVisit(ctx, { provider_id: ctx.unlicensedUserId });
    const drug = await drugOf(ctx.organizationId, 'amoxicillin-500-capsule');
    const created = await createDraft(app, ctx.unlicensedToken, visit.id, { items: [{ drug_catalog_item_id: drug.id }] });
    expect(created.status).toBe(201);
    const refused = await issue(app, ctx.unlicensedToken, created.body.data.id);
    expect(refused.status).toBe(403);
    expect(refused.body.message).toBe(msg('prescription.license_required'));
    expect(refused.body.error).toMatchObject({ code: 'license_required' });
    expect((await prisma.prescription.findUniqueOrThrow({ where: { id: created.body.data.id } })).status).toBe('draft');
  });

  it('refuses a signed-in member who is not a provider (an Admin) — the issuer becomes the prescriber (RX3)', async () => {
    const { draft } = await draftWith(app, ctx);
    const refused = await issue(app, ctx.adminToken, draft.id);
    expect(refused.status).toBe(403);
    expect(refused.body.message).toBe(msg('errors.providers_only'));
  });

  it('keeps an issued prescription immutable: edit and discard answer 409 not_draft (RX8)', async () => {
    const { draft } = await draftWith(app, ctx);
    const issued = await issue(app, ctx.doctorToken, draft.id);
    const edit = await request(app).put(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.doctorToken)).send({ expected_updated_at: issued.body.data.updated_at, notes: 'x' });
    expect(edit.status).toBe(409);
    expect(edit.body.message).toBe(msg('prescription.not_draft'));
    expect((await request(app).delete(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.doctorToken))).status).toBe(409);
    expect((await issue(app, ctx.doctorToken, draft.id)).status).toBe(409);
  });

  it('goes by the patient\'s insurance: the route defaults to it and the coverage is copied at issue (RX7)', async () => {
    const insurer = await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Rx Insurer', name_ar: 'تأمين' } });
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-RX-INS', first_name: 'Insured', last_name: 'Patient', phone: '+966500004010' } });
    await prisma.patientCoverage.create({
      data: {
        organization_id: ctx.organizationId, patient_id: patient.id, file_type: 'insurance', insurance_company_id: insurer.id, member_number: 'M-77',
        policy_number: 'POL-1', card_expiry: new Date('2099-01-01T00:00:00.000Z'), recorded_by: ctx.userId,
      },
    });
    const visit = await createVisit(ctx, { patient_id: patient.id });
    await prisma.diagnosis.create({
      data: { organization_id: ctx.organizationId, encounter_id: visit.id, patient_id: patient.id, kind: 'diagnosis', code: 'K05.10', name: 'Gingivitis', type: 'primary', certainty: 'confirmed' },
    });
    const drug = await drugOf(ctx.organizationId, 'chlorhexidine-012-mouthwash');
    const draft = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drug.id }] });
    expect(draft.body.data.payment_route).toBe('insurance');
    const issued = await issue(app, ctx.doctorToken, draft.body.data.id);
    expect(issued.status).toBe(200);
    expect(issued.body.data.coverage_snapshot).toMatchObject({ insurer_name: 'Rx Insurer', member_number: 'M-77', policy_number: 'POL-1', card_expiry: '2099-01-01' });
    expect(issued.body.data.diagnoses).toEqual([expect.objectContaining({ code: 'K05.10', name: 'Gingivitis', removed: false })]);
  });

  it('copies a weight recorded in the last 30 days (RX7)', async () => {
    const visit = await createVisit(ctx);
    await prisma.visitIntake.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: ctx.patientId, encounter_id: visit.id, weight: 62.5, recorded_by: ctx.doctorUserId },
    });
    const drug = await drugOf(ctx.organizationId, 'amoxicillin-500-capsule');
    const draft = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drug.id }] });
    const issued = await issue(app, ctx.doctorToken, draft.body.data.id);
    expect(issued.body.data).toMatchObject({ weight_kg: 62.5, weight_on: today() });
  });
});
