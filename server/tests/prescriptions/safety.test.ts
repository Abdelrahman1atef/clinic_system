import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { API, createDraft, createVisit, drugOf, issue, seedRxContext, type RxContext } from './fixtures';

/**
 * 053 (MVP v1.51 §28 RX9–RX11, D5): the warnings on every draft answer, the one recorded *Issue anyway* for high ones (409
 * `warnings_unacknowledged` without it), nothing for cautions, duplicates against a running course, and the outright refusals.
 */
describe('prescription safety warnings', () => {
  let ctx: RxContext;

  const patientWith = (data: { allergies?: string[]; chronic_conditions?: string[]; current_medications?: string[] }, tag: string) =>
    prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-RX-${tag}`, first_name: tag, last_name: 'Patient', phone: `+9665000050${String(tag.length).padStart(2, '0')}`, ...data },
    });

  const draftFor = async (patientId: string, slugs: string[]) => {
    const visit = await createVisit(ctx, { patient_id: patientId });
    const items = await Promise.all(slugs.map(async (slug) => ({ drug_catalog_item_id: (await drugOf(ctx.organizationId, slug)).id })));
    const res = await createDraft(app, ctx.doctorToken, visit.id, { items });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    return res.body.data as { id: string; warnings: { key: string; severity: string; rule: string }[] };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  it('warns high on a penicillin allergy; issuing needs it acknowledged, and records what was shown and why', async () => {
    const patient = await patientWith({ allergies: ['Penicillin / البنسلين'] }, 'PEN');
    const draft = await draftFor(patient.id, ['amoxicillin-500-capsule']);
    expect(draft.warnings).toEqual([expect.objectContaining({ key: 'allergy_class:1:penicillin', severity: 'high', rule: 'allergy_class' })]);

    const refused = await issue(app, ctx.doctorToken, draft.id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msg('prescription.warnings_unacknowledged'));
    expect(refused.body.error).toMatchObject({ code: 'warnings_unacknowledged', missing: ['allergy_class:1:penicillin'] });
    expect(refused.body.error.warnings).toHaveLength(1);

    const issued = await issue(app, ctx.doctorToken, draft.id, { acknowledged: ['allergy_class:1:penicillin'], ack_reason: 'Tolerated amoxicillin before' });
    expect(issued.status).toBe(200);
    expect(issued.body.data.safety_acknowledgements).toMatchObject({
      acknowledged: ['allergy_class:1:penicillin'], reason: 'Tolerated amoxicillin before', shown: [expect.objectContaining({ key: 'allergy_class:1:penicillin' })],
    });
    const entry = await waitForAudit({ entity_type: 'prescription', action: 'update', entity_id: draft.id });
    expect(JSON.stringify(entry.changes)).toContain('Tolerated amoxicillin before');
  });

  it('needs nothing for a caution (asthma with ibuprofen)', async () => {
    const patient = await patientWith({ allergies: ['Latex'], chronic_conditions: ['Asthma / الربو'] }, 'ASTHMA');
    const draft = await draftFor(patient.id, ['ibuprofen-400-tablet']);
    expect(draft.warnings).toEqual([expect.objectContaining({ key: 'condition:1:asthma', severity: 'caution' })]);
    expect((await issue(app, ctx.doctorToken, draft.id)).status).toBe(200);
  });

  it('warns high on warfarin with metronidazole, and on two NSAIDs (here or in a course still running)', async () => {
    const patient = await patientWith({ allergies: ['Latex'], current_medications: ['Warfarin / وارفارين'] }, 'WARF');
    const interacting = await draftFor(patient.id, ['metronidazole-400-tablet']);
    expect(interacting.warnings.map((w) => `${w.severity}|${w.key}`)).toContain('high|interaction:1:anticoagulant');

    const plain = await patientWith({ allergies: ['Latex'] }, 'NSAID');
    const two = await draftFor(plain.id, ['ibuprofen-400-tablet', 'naproxen-250-tablet']);
    expect(two.warnings.map((w) => `${w.severity}|${w.key}`)).toContain('high|duplicate_class:2:nsaid');

    const first = await draftFor(plain.id, ['ibuprofen-400-tablet']);
    expect((await issue(app, ctx.doctorToken, first.id)).status).toBe(200);
    const later = await draftFor(plain.id, ['diclofenac-potassium-50-tablet']);
    expect(later.warnings.map((w) => `${w.severity}|${w.key}`)).toContain('high|duplicate_course:1:nsaid');
  });

  // Phase 1b (RX21): an empty list is "nobody asked yet" (caution) until the patient says "No known allergies".
  it('says once that the allergies were never asked (caution, status unknown) and that a typed drug is not checked', async () => {
    const patient = await patientWith({}, 'NOALLERGY');
    const visit = await createVisit(ctx, { patient_id: patient.id });
    const res = await createDraft(app, ctx.doctorToken, visit.id, {
      items: [{ generic_name: 'Herbal rinse', form: 'mouthwash', dose: 10, dose_unit: 'ml', frequency: 'bid', duration_days: 3 }],
    });
    expect(res.body.data.warnings.map((w: { key: string; severity: string }) => `${w.severity}|${w.key}`)).toEqual(['caution|allergy_unknown', 'info|not_checked:1']);
  });

  it('refuses outright: no lines, an entry switched off or made controlled since, an inactive patient (RX11)', async () => {
    const patient = await patientWith({ allergies: ['Latex'] }, 'REFUSE');
    const visit = await createVisit(ctx, { patient_id: patient.id });
    const empty = await createDraft(app, ctx.doctorToken, visit.id, { items: [] });
    const noItems = await issue(app, ctx.doctorToken, empty.body.data.id);
    expect(noItems.status).toBe(422);
    expect(noItems.body.message).toBe(msg('prescription.no_items'));

    const own = await prisma.drugCatalogItem.create({
      data: { organization_id: ctx.organizationId, generic_name: 'Clinic drug', form: 'tablet', route: 'oral', strength: '5 mg', search_text: 'clinic drug', dose_unit: 'tablet', default_dose: 1, default_frequency: 'bid', default_duration_days: 3 },
    });
    const withOwn = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: own.id }] });
    await prisma.drugCatalogItem.update({ where: { id: own.id }, data: { is_active: false } });
    const off = await issue(app, ctx.doctorToken, withOwn.body.data.id);
    expect(off.status).toBe(409);
    expect(off.body.error).toMatchObject({ code: 'drug_unavailable', positions: [1] });
    await prisma.drugCatalogItem.update({ where: { id: own.id }, data: { is_active: true, controlled: true } });
    expect((await issue(app, ctx.doctorToken, withOwn.body.data.id)).status).toBe(409);

    const draft = await draftFor(patient.id, ['paracetamol-500-tablet']);
    await prisma.patient.update({ where: { id: patient.id }, data: { status: 'inactive' } });
    const inactive = await issue(app, ctx.doctorToken, draft.id);
    expect(inactive.status).toBe(409);
    expect(inactive.body.message).toBe(msg('prescription.patient_inactive'));
  });

  it('never offers a controlled entry in the picker (RX12)', async () => {
    await prisma.drugCatalogItem.create({
      data: { organization_id: ctx.organizationId, generic_name: 'Codeine phosphate', form: 'tablet', route: 'oral', strength: '30 mg', controlled: true, search_text: 'codeine phosphate' },
    });
    const res = await request(app).get(`${API}/drug-catalog?q=codeine`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
  });
});
