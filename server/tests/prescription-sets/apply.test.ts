import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { msg } from '../setup/i18n';
import { API, addDiagnosis, createDraft, createVisit, drugOf, issue, seedRxContext, type RxContext } from '../prescriptions/fixtures';

/**
 * 053 phase 1b (MVP v1.51 §28 RX18, SC-001): a set fills a new draft in one click — its lines with the catalogue's defaults for what
 * it leaves out, the visit's confirmed primary diagnoses linked; a deactivated or controlled entry is skipped with a note; a set the
 * caller may not use answers 404; panel → chip → *Issue and print* is three clicks.
 */
describe('a draft from a set', () => {
  let ctx: RxContext;

  const setOf = (seedKey: string) => prisma.prescriptionSet.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: seedKey } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app, 'apply');
    await prisma.patient.update({ where: { id: ctx.patientId }, data: { allergy_status: 'none_known' } });
  });
  afterAll(disconnectDb);

  it('copies the set\'s lines with the catalogue defaults and links the visit\'s diagnosis — then issues in one more click', async () => {
    const visit = await createVisit(ctx);
    const finding = await addDiagnosis(ctx.organizationId, visit.id, ctx.patientId, { code: 'K04.7' });
    const set = await setOf('dental:abscess');
    const res = await createDraft(app, ctx.doctorToken, visit.id, { set_id: set.id });
    expect(res.status).toBe(201);
    expect(res.body.data.skipped).toEqual([]);
    expect(res.body.data.items).toEqual([
      expect.objectContaining({ generic_name: 'Amoxicillin', strength: '500 mg', dose: 1, dose_unit: 'capsule', frequency: 'tid', duration_days: 5, quantity: 15 }),
      expect.objectContaining({ generic_name: 'Ibuprofen', strength: '400 mg', dose: 1, dose_unit: 'tablet', frequency: 'tid', duration_days: 3, quantity: 9 }),
    ]);
    expect(res.body.data.diagnoses).toEqual([expect.objectContaining({ diagnosis_id: finding.id, code: 'K04.7' })]);
    expect((await issue(app, ctx.doctorToken, res.body.data.id)).status).toBe(200);
  });

  it('skips a deactivated or controlled entry with a note and keeps the rest', async () => {
    const chlorhexidine = await drugOf(ctx.organizationId, 'chlorhexidine-012-mouthwash');
    const paracetamol = await drugOf(ctx.organizationId, 'paracetamol-500-tablet');
    await prisma.drugCatalogItem.update({ where: { id: chlorhexidine.id }, data: { is_active: false } });
    await prisma.drugCatalogItem.update({ where: { id: paracetamol.id }, data: { controlled: true } });
    try {
      const visit = await createVisit(ctx);
      const res = await createDraft(app, ctx.doctorToken, visit.id, { set_id: (await setOf('dental:after-extraction')).id });
      expect(res.status).toBe(201);
      expect(res.body.data.items.map((i: { generic_name: string }) => i.generic_name)).toEqual(['Ibuprofen']);
      expect(res.body.data.skipped).toEqual([
        { position: 2, generic_name: 'Paracetamol', reason: 'controlled' },
        { position: 3, generic_name: 'Chlorhexidine gluconate 0.12%', reason: 'inactive' },
      ]);
    } finally {
      await prisma.drugCatalogItem.update({ where: { id: chlorhexidine.id }, data: { is_active: true } });
      await prisma.drugCatalogItem.update({ where: { id: paracetamol.id }, data: { controlled: false } });
    }
  });

  it('uses the caller\'s own personal set, never another prescriber\'s (404), nor a switched-off set (404)', async () => {
    const { userId } = await createUserWithRoles(app, ctx, ['doctor']);
    const theirs = await prisma.prescriptionSet.create({
      data: { organization_id: ctx.organizationId, owner_user_id: userId, name: 'Theirs', items: [{ drug_seed_key: 'dental:ibuprofen-400-tablet' }] },
    });
    const visit = await createVisit(ctx);
    const refused = await createDraft(app, ctx.doctorToken, visit.id, { set_id: theirs.id });
    expect(refused.status).toBe(404);
    expect(refused.body.message).toBe(msg('prescription_set.not_found'));
    const off = await setOf('dental:pericoronitis');
    await prisma.prescriptionSet.update({ where: { id: off.id }, data: { is_active: false } });
    expect((await createDraft(app, ctx.doctorToken, visit.id, { set_id: off.id })).status).toBe(404);
    await prisma.prescriptionSet.update({ where: { id: off.id }, data: { is_active: true } });
  });

  it('takes one source only — lines, a set or an earlier prescription (400)', async () => {
    const visit = await createVisit(ctx);
    const drug = await drugOf(ctx.organizationId, 'ibuprofen-400-tablet');
    const res = await createDraft(app, ctx.doctorToken, visit.id, { set_id: (await setOf('dental:abscess')).id, items: [{ drug_catalog_item_id: drug.id }] });
    expect(res.status).toBe(400);
  });

  it('keeps the window and the scope of any draft: a closed visit 409, another provider\'s visit 404 for a Doctor', async () => {
    const set = await setOf('dental:abscess');
    const closed = await createVisit(ctx, { status: 'completed', end_time: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) });
    expect((await createDraft(app, ctx.doctorToken, closed.id, { set_id: set.id })).status).toBe(409);
    const theirs = await createVisit(ctx, { provider_id: ctx.unlicensedUserId });
    expect((await createDraft(app, ctx.doctorToken, theirs.id, { set_id: set.id })).status).toBe(404);
    const viaApi = await request(app).get(`${API}/prescription-sets?encounter_id=${theirs.id}`).set(bearer(ctx.doctorToken));
    expect(viaApi.status).toBe(200);
  });
});
