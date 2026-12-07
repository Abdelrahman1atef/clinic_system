import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { createClinic } from '../setup/identity';
import { msg } from '../setup/i18n';
import { API, createDraft, createVisit, drugOf, seedRxContext, type RxContext } from '../prescriptions/fixtures';

/**
 * 053 (MVP v1.51 §28 RX12–RX13, §5, §6): the clinic's drug list — the prescriber's search and most used, Drug Catalog Write's
 * add / edit / switch off (never delete), a starter entry's locked identity, two clinics; and the two settings the print reads
 * (a provider's licence and specialty, the clinic's paper size).
 */
describe('the drug list', () => {
  let ctx: RxContext;
  const get = (path: string, token = ctx.doctorToken) => request(app).get(`${API}/drug-catalog${path}`).set(bearer(token));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  it('offers ten entries on focus — the most used first, filled up for a new clinic — never a controlled one', async () => {
    const empty = await get('');
    expect(empty.status).toBe(200);
    expect(empty.body.data).toMatchObject({ mode: 'most_used' });
    expect(empty.body.data.items).toHaveLength(10);

    const visit = await createVisit(ctx);
    const metronidazole = await drugOf(ctx.organizationId, 'metronidazole-400-tablet');
    for (let i = 0; i < 2; i += 1) await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: metronidazole.id }] });
    const used = await get('');
    expect(used.body.data.items[0]).toMatchObject({ id: metronidazole.id, generic_name: 'Metronidazole' });
    expect(used.body.data.items.every((d: { controlled: boolean; is_active: boolean }) => !d.controlled && d.is_active)).toBe(true);
  });

  it('searches English and Arabic names and brands, folded', async () => {
    const names = async (q: string) => (await get(`?q=${encodeURIComponent(q)}`)).body.data.items.map((d: { generic_name: string }) => d.generic_name);
    expect(await names('amox')).toEqual(expect.arrayContaining(['Amoxicillin', 'Amoxicillin + clavulanic acid']));
    expect(await names('اموكسي')).toEqual(expect.arrayContaining(['Amoxicillin']));
    expect(await names('augmentin')).toEqual(['Amoxicillin + clavulanic acid', 'Amoxicillin + clavulanic acid']);
    expect(await names('zzz-nothing')).toEqual([]);
  });

  it('lets Owner and Admin add, edit and switch entries off and on — never delete them', async () => {
    const created = await request(app)
      .post(`${API}/drug-catalog`)
      .set(bearer(ctx.adminToken))
      .send({ generic_name: 'Mefenamic acid', generic_name_ar: 'حمض الميفيناميك', form: 'capsule', route: 'oral', strength: '250 mg', strength_mg: 250, safety_classes: ['nsaid'], max_daily_mg_adult: 1500 });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ is_system: false, is_active: true, controlled: false, strength_mg: 250 });
    expect(created.body.data.search_text).toBeUndefined();
    const id = created.body.data.id as string;

    expect((await request(app).put(`${API}/drug-catalog/${id}`).set(bearer(ctx.ownerToken)).send({ strength: '500 mg', strength_mg: 500 })).body.data.strength).toBe('500 mg');
    expect((await request(app).post(`${API}/drug-catalog/${id}/deactivate`).set(bearer(ctx.ownerToken))).body.data.is_active).toBe(false);
    expect((await get('?q=mefenamic')).body.data.items).toEqual([]);
    const inactive = await get('?all=true&status=inactive', ctx.adminToken);
    expect(inactive.body.data.items.map((d: { id: string }) => d.id)).toContain(id);
    expect((await request(app).post(`${API}/drug-catalog/${id}/activate`).set(bearer(ctx.ownerToken))).body.data.is_active).toBe(true);
    expect((await request(app).delete(`${API}/drug-catalog/${id}`).set(bearer(ctx.ownerToken))).status).toBe(404);
    expect(await waitForAudit({ entity_type: 'drug_catalog_item', action: 'create', entity_id: id })).not.toBeNull();
    expect(await waitForAudit({ entity_type: 'drug_catalog_item', action: 'update', entity_id: id })).not.toBeNull();
  });

  it('keeps a starter entry\'s generic name, form, strength and route (422), and lets its defaults change', async () => {
    const amoxicillin = await drugOf(ctx.organizationId, 'amoxicillin-500-capsule');
    for (const change of [{ generic_name: 'Amox' }, { strength: '250 mg' }, { form: 'tablet' }, { route: 'topical' }]) {
      const res = await request(app).put(`${API}/drug-catalog/${amoxicillin.id}`).set(bearer(ctx.adminToken)).send(change);
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg('drug_catalog.identity_locked'));
    }
    const ok = await request(app).put(`${API}/drug-catalog/${amoxicillin.id}`).set(bearer(ctx.adminToken)).send({ default_duration_days: 7, default_instructions_en: 'Every 8 hours.' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ default_duration_days: 7, default_instructions_en: 'Every 8 hours.', generic_name: 'Amoxicillin' });
  });

  it('refuses an unknown safety class and a bad duration', async () => {
    const bad = (body: Record<string, unknown>) => request(app).post(`${API}/drug-catalog`).set(bearer(ctx.adminToken)).send({ generic_name: 'X', form: 'tablet', route: 'oral', strength: '1 mg', ...body });
    expect((await bad({ safety_classes: ['opioid'] })).status).toBe(400);
    expect((await bad({ default_duration_days: 91 })).status).toBe(400);
    expect((await bad({ form: 'injection' })).status).toBe(400);
  });

  it('lets clinical roles view the list while only Drug Catalog Write can change it', async () => {
    const add = (token: string) => request(app).post(`${API}/drug-catalog`).set(bearer(token)).send({ generic_name: 'Y', form: 'tablet', route: 'oral', strength: '1 mg' });
    for (const token of [ctx.doctorToken, ctx.assistantToken, ctx.receptionistToken, ctx.accountantToken]) expect((await add(token)).status).toBe(403);
    for (const token of [ctx.doctorToken, ctx.assistantToken]) expect((await get('', token)).status).toBe(200);
    expect((await get('', ctx.receptionistToken)).status).toBe(200);
    expect((await get('', ctx.accountantToken)).status).toBe(200);
  });

  it('answers 404 to another clinic', async () => {
    const amoxicillin = await drugOf(ctx.organizationId, 'amoxicillin-500-capsule');
    const other = await createClinic('Other Drug Clinic');
    const { token } = await createUserWithRoles(app, { ...other, roleId: other.roles.owner, userId: '' }, ['owner']);
    expect((await request(app).put(`${API}/drug-catalog/${amoxicillin.id}`).set(bearer(token)).send({ default_dose: 2 })).status).toBe(404);
    expect((await request(app).post(`${API}/drug-catalog/${amoxicillin.id}/deactivate`).set(bearer(token))).status).toBe(404);
    expect((await get('?q=amox', token)).body.data.items.every((d: { id: string }) => d.id !== amoxicillin.id)).toBe(true);
  });

  it('keeps a provider\'s licence number and specialty (Admin → Users) and the clinic\'s paper size (Organization Write)', async () => {
    const user = await request(app).put(`${API}/users/${ctx.unlicensedUserId}`).set(bearer(ctx.adminToken)).send({ license_number: 'SCFHS-777', specialty: 'Oral surgery' });
    expect(user.status).toBe(200);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: ctx.unlicensedUserId } })).toMatchObject({ license_number: 'SCFHS-777', specialty: 'Oral surgery' });

    const org = await request(app).put(`${API}/organizations/${ctx.organizationId}`).set(bearer(ctx.ownerToken)).send({ prescription_paper_size: 'a4', license_number: 'MOH-1' });
    expect(org.status).toBe(200);
    expect(org.body.data).toMatchObject({ prescription_paper_size: 'a4', license_number: 'MOH-1' });
    expect((await request(app).put(`${API}/organizations/${ctx.organizationId}`).set(bearer(ctx.ownerToken)).send({ prescription_paper_size: 'letter' })).status).toBe(400);
  });
});
