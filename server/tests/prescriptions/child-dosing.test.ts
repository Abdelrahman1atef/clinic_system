import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import {
  API, childPatient, createDraft, createVisit, dayPlus, drugOf, issue, recordWeight, seedRxContext, today, type RxContext,
} from './fixtures';

/**
 * 053 phase 1b (MVP v1.51 §28 RX14, §21 Prescriptions 6): a patient under 12 is dosed by weight — the latest intake weight of the
 * last 30 days is used and copied at issue; without one (or an older one) a caution asks for it, issuing stays possible; a mg/kg
 * dose outside the entry's range or above its daily maximum is high; a set or a repeat is dosed again from today's weight, in mL
 * rounded to 0.5 and capped at the adult single dose.
 */
describe('child dosing from the intake weight', () => {
  let ctx: RxContext;

  const labels = (warnings: { key: string; severity: string }[]) => warnings.map((w) => `${w.severity}|${w.key}`);
  const visitList = (visitId: string) => request(app).get(`${API}/encounters/${visitId}/prescriptions`).set(bearer(ctx.doctorToken));
  const suspension = (slug = 'amoxicillin-250-5-suspension') => drugOf(ctx.organizationId, slug);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app, 'child');
  });
  afterAll(disconnectDb);

  it('tells the visit a child is dosed by weight — the age, the weight of the last 30 days and its day', async () => {
    const child = await childPatient(ctx, 'SIX', 6);
    await recordWeight(ctx, 20, 2, child.id);
    const visit = await createVisit(ctx, { patient_id: child.id });
    const res = await visitList(visit.id);
    expect(res.status).toBe(200);
    expect(res.body.data.dosing).toEqual({ age_years: 6, child: true, weight_kg: 20, weight_on: dayPlus(today(), -2), weight_age_days: 2, weight_fresh: true });
  });

  it('keeps a weight-based line\'s mg/kg, raises nothing inside the range, and copies the weight with its day at issue', async () => {
    const child = await childPatient(ctx, 'TWENTY', 6);
    await recordWeight(ctx, 20, 0, child.id);
    const visit = await createVisit(ctx, { patient_id: child.id });
    const drug = await suspension();
    const draft = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drug.id, dose: 12, dose_unit: 'ml', mg_per_kg: 30 }] });
    expect(draft.status).toBe(201);
    expect(draft.body.data.items[0]).toMatchObject({ dose: 12, dose_unit: 'ml', mg_per_kg: 30, quantity: 180, quantity_unit: 'ml' });
    expect(draft.body.data.items[0].limits).toMatchObject({ strength_mg: 250, strength_per_ml: 5, paed_mg_per_kg_dose_max: 30, paed_max_single_mg: 1000 });
    expect(labels(draft.body.data.warnings)).toEqual([]);
    const issued = await issue(app, ctx.doctorToken, draft.body.data.id);
    expect(issued.status).toBe(200);
    expect(issued.body.data).toMatchObject({ weight_kg: 20, weight_on: today(), allergy_status_snapshot: 'none_known' });
  });

  it('asks for a weight (caution) when there is none or it is older than 30 days — issuing stays possible', async () => {
    const none = await childPatient(ctx, 'NOWEIGHT', 5);
    const v1 = await createVisit(ctx, { patient_id: none.id });
    const d1 = await createDraft(app, ctx.doctorToken, v1.id, { items: [{ drug_catalog_item_id: (await suspension()).id }] });
    expect(labels(d1.body.data.warnings)).toContain('caution|weight_missing');
    expect((await issue(app, ctx.doctorToken, d1.body.data.id)).status).toBe(200);

    const old = await childPatient(ctx, 'OLDWEIGHT', 5);
    await recordWeight(ctx, 18, 45, old.id);
    const v2 = await createVisit(ctx, { patient_id: old.id });
    expect((await visitList(v2.id)).body.data.dosing).toMatchObject({ weight_kg: 18, weight_age_days: 45, weight_fresh: false });
    const d2 = await createDraft(app, ctx.doctorToken, v2.id, { items: [{ drug_catalog_item_id: (await suspension()).id }] });
    expect(labels(d2.body.data.warnings)).toContain('caution|weight_stale');
    const issued = await issue(app, ctx.doctorToken, d2.body.data.id);
    // An old weight is not the dose's weight: nothing is copied.
    expect(issued.body.data).toMatchObject({ weight_kg: null, weight_on: null });
  });

  it('warns high on a mg/kg outside the entry\'s range and above its daily maximum', async () => {
    const child = await childPatient(ctx, 'FIFTEEN', 4);
    await recordWeight(ctx, 15, 1, child.id);
    const visit = await createVisit(ctx, { patient_id: child.id });
    const res = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: (await suspension()).id, dose: 12, dose_unit: 'ml' }] });
    expect(labels(res.body.data.warnings)).toEqual(['high|paed_daily_max:1', 'high|paed_dose_range:1']);
  });

  it('doses a set again from today\'s weight — mL rounded to the half millilitre', async () => {
    const child = await childPatient(ctx, 'THIRTEEN', 3);
    await recordWeight(ctx, 13, 0, child.id);
    const visit = await createVisit(ctx, { patient_id: child.id });
    const set = await prisma.prescriptionSet.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'dental:child-after-extraction' } });
    const res = await createDraft(app, ctx.doctorToken, visit.id, { set_id: set.id });
    expect(res.status).toBe(201);
    // Paracetamol 120 mg/5 mL at 15 mg/kg: 195 mg = 8.125 mL → 8 mL; ibuprofen 100 mg/5 mL at 10 mg/kg: 130 mg = 6.5 mL.
    expect(res.body.data.items).toEqual([
      expect.objectContaining({ generic_name: 'Paracetamol', dose: 8, dose_unit: 'ml', mg_per_kg: 15, quantity: 96, quantity_unit: 'ml' }),
      expect.objectContaining({ generic_name: 'Ibuprofen', dose: 6.5, dose_unit: 'ml', mg_per_kg: 10, quantity: 58.5, quantity_unit: 'ml' }),
    ]);
  });

  it('doses a repeat again from today\'s weight, capped at the adult single dose', async () => {
    const child = await childPatient(ctx, 'FORTY', 10);
    await recordWeight(ctx, 40, 0, child.id);
    const first = await createVisit(ctx, { patient_id: child.id });
    const draft = await createDraft(app, ctx.doctorToken, first.id, { items: [{ drug_catalog_item_id: (await suspension()).id }] });
    const high = (draft.body.data.warnings as { key: string; severity: string }[]).filter((w) => w.severity === 'high').map((w) => w.key);
    const issued = await issue(app, ctx.doctorToken, draft.body.data.id, { acknowledged: high });
    expect(issued.status).toBe(200);

    const second = await createVisit(ctx, { patient_id: child.id });
    const repeat = await createDraft(app, ctx.doctorToken, second.id, { repeat_of: issued.body.data.id });
    expect(repeat.status).toBe(201);
    // 40 kg × 30 mg/kg = 1,200 mg, capped at 1,000 mg = 20 mL of 250 mg/5 mL.
    expect(repeat.body.data.items[0]).toMatchObject({ dose: 20, dose_unit: 'ml', mg_per_kg: 30 });
  });

  it('leaves an adult\'s set doses alone (no weight dosing from 12 years)', async () => {
    const adult = await childPatient(ctx, 'TWELVE', 12);
    await recordWeight(ctx, 45, 0, adult.id);
    const visit = await createVisit(ctx, { patient_id: adult.id });
    expect((await visitList(visit.id)).body.data.dosing).toMatchObject({ age_years: 12, child: false });
    const set = await prisma.prescriptionSet.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'dental:child-after-extraction' } });
    const res = await createDraft(app, ctx.doctorToken, visit.id, { set_id: set.id });
    // The catalogue's usual dose (5 mL), the set's mg/kg kept for the record.
    expect(res.body.data.items[0]).toMatchObject({ dose: 5, dose_unit: 'ml' });
  });
});
