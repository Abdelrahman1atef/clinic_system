import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { createClinic } from '../setup/identity';
import { msg } from '../setup/i18n';
import { DENTAL_SET_SEED, seedDentalSets } from '../../src/modules/prescription-set/prescription-set.seed';
import { MAX_PERSONAL_SETS } from '../../src/modules/prescription-set/prescription-set.constants';
import { API, addDiagnosis, createVisit, drugOf, seedRxContext, type RxContext } from '../prescriptions/fixtures';

/**
 * 053 phase 1b (MVP v1.51 §28 RX18, §21 Prescriptions): favourite sets — a prescriber's own (theirs only: another's answers 404,
 * at most 50) and the clinic's (Drug Catalog Write), 1–10 lines, the visit's chips in order (matching diagnosis codes first, then
 * personal, then clinic-wide), six starter sets seeded once and never overwritten, soft delete, audited, other clinics 404.
 */
describe('prescription sets', () => {
  let ctx: RxContext;
  let otherDoctorToken: string;

  const sets = (token: string, encounterId?: string) =>
    request(app).get(`${API}/prescription-sets${encounterId ? `?encounter_id=${encounterId}` : ''}`).set(bearer(token));
  const createSet = (token: string, body: Record<string, unknown>) => request(app).post(`${API}/prescription-sets`).set(bearer(token)).send(body);
  const line = async (slug = 'ibuprofen-400-tablet') => ({ drug_catalog_item_id: (await drugOf(ctx.organizationId, slug)).id });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app, 'sets');
    await startAudit();
    ({ token: otherDoctorToken } = await createUserWithRoles(app, ctx, ['doctor']));
  });
  afterAll(disconnectDb);

  it('seeds the six clinic-wide starter sets once for a dental clinic, naming drugs of its list', async () => {
    const seeded = await prisma.prescriptionSet.findMany({ where: { organization_id: ctx.organizationId, seed_key: { not: null } } });
    expect(seeded.map((s) => s.seed_key).sort()).toEqual(DENTAL_SET_SEED.map((s) => s.seed_key).sort());
    expect(seeded).toHaveLength(6);
    expect(seeded.every((s) => s.owner_user_id === null && s.is_active)).toBe(true);
    const keys = new Set((await prisma.drugCatalogItem.findMany({ where: { organization_id: ctx.organizationId }, select: { seed_key: true } })).map((d) => d.seed_key));
    for (const set of DENTAL_SET_SEED) for (const item of set.items) expect(keys.has(item.drug_seed_key ?? '')).toBe(true);
  });

  it('is insert-only: an edited or deleted starter set is never touched again', async () => {
    const abscess = await prisma.prescriptionSet.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'dental:abscess' } });
    const dry = await prisma.prescriptionSet.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'dental:dry-socket' } });
    await prisma.prescriptionSet.update({ where: { id: abscess.id }, data: { name: 'Our abscess set' } });
    await prisma.prescriptionSet.update({ where: { id: dry.id }, data: { deleted_at: new Date() } });
    await seedDentalSets(ctx.organizationId);
    expect((await prisma.prescriptionSet.findUniqueOrThrow({ where: { id: abscess.id } })).name).toBe('Our abscess set');
    expect((await prisma.prescriptionSet.findUniqueOrThrow({ where: { id: dry.id } })).deleted_at).not.toBeNull();
    expect(await prisma.prescriptionSet.count({ where: { organization_id: ctx.organizationId, seed_key: { not: null } } })).toBe(6);
    await prisma.prescriptionSet.update({ where: { id: dry.id }, data: { deleted_at: null } });
  });

  it('keeps a personal set for its owner only — another prescriber never sees, changes or deletes it (404)', async () => {
    const res = await createSet(ctx.doctorToken, { name: 'My extraction', items: [await line()] });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ scope: 'personal', name: 'My extraction', items: [expect.objectContaining({ generic_name: 'Ibuprofen', unavailable: null })] });
    const id = res.body.data.id as string;
    expect((await sets(ctx.doctorToken)).body.data.map((s: { id: string }) => s.id)).toContain(id);
    expect((await sets(otherDoctorToken)).body.data.map((s: { id: string }) => s.id)).not.toContain(id);
    expect((await request(app).put(`${API}/prescription-sets/${id}`).set(bearer(otherDoctorToken)).send({ name: 'Mine now' })).status).toBe(404);
    expect((await request(app).delete(`${API}/prescription-sets/${id}`).set(bearer(otherDoctorToken))).status).toBe(404);
    const entry = await waitForAudit({ entity_type: 'prescription_set', action: 'create', entity_id: id });
    expect(entry).not.toBeNull();
  });

  it('lets only Drug Catalog Write keep clinic-wide sets (a Doctor asking for one: 403)', async () => {
    const refused = await createSet(ctx.doctorToken, { scope: 'clinic', name: 'Clinic set', items: [await line()] });
    expect(refused.status).toBe(403);
    const made = await createSet(ctx.adminToken, { scope: 'clinic', name: 'Clinic set', name_ar: 'مجموعة العيادة', items: [await line()] });
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({ scope: 'clinic', owner_user_id: null });
    const edit = await request(app).put(`${API}/prescription-sets/${made.body.data.id}`).set(bearer(ctx.doctorToken)).send({ name: 'Changed' });
    expect(edit.status).toBe(403);
    const manage = await request(app).get(`${API}/prescription-sets/manage`).set(bearer(ctx.adminToken));
    expect(manage.status).toBe(200);
    expect(manage.body.data.map((s: { id: string }) => s.id)).toContain(made.body.data.id);
    const doctorManage = await request(app).get(`${API}/prescription-sets/manage`).set(bearer(ctx.doctorToken));
    expect(doctorManage.status).toBe(200);
    expect(doctorManage.body.data.map((s: { id: string }) => s.id)).toContain(made.body.data.id);
  });

  it('holds 1 to 10 lines, a name in one language at least, and drugs of the clinic\'s list only', async () => {
    const eleven = await Promise.all(Array.from({ length: 11 }, () => line('paracetamol-500-tablet')));
    expect((await createSet(ctx.doctorToken, { name: 'Too many', items: eleven })).status).toBe(400);
    expect((await createSet(ctx.doctorToken, { name: 'Empty', items: [] })).status).toBe(400);
    expect((await createSet(ctx.doctorToken, { items: [await line()] })).status).toBe(400);
    const unknown = await createSet(ctx.doctorToken, { name: 'Unknown drug', items: [{ drug_catalog_item_id: '00000000-0000-4000-8000-0000000000ab' }] });
    expect(unknown.status).toBe(400);
    const typed = await createSet(ctx.doctorToken, { name: 'Typed', items: [{ generic_name: 'Herbal rinse' }] });
    expect(typed.status).toBe(400);
  });

  it('stops a prescriber at 50 personal sets (422 personal_limit)', async () => {
    const { token, userId } = await createUserWithRoles(app, ctx, ['doctor']);
    await prisma.prescriptionSet.createMany({
      data: Array.from({ length: MAX_PERSONAL_SETS }, (_, i) => ({
        organization_id: ctx.organizationId, owner_user_id: userId, name: `Set ${i}`, items: [{ drug_seed_key: 'dental:ibuprofen-400-tablet' }],
      })),
    });
    const refused = await createSet(token, { name: 'One more', items: [await line()] });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toBe(msg('prescription_set.personal_limit'));
  });

  it('orders the visit\'s chips: sets naming its diagnosis codes first, then personal, then clinic-wide', async () => {
    const visit = await createVisit(ctx);
    await addDiagnosis(ctx.organizationId, visit.id, ctx.patientId, { code: 'K04.7' });
    const res = await sets(ctx.doctorToken, visit.id);
    expect(res.status).toBe(200);
    const list = res.body.data as { seed_key: string | null; scope: string; matches: boolean }[];
    const firstOther = list.findIndex((s) => !s.matches);
    expect(list.slice(0, firstOther).map((s) => s.seed_key).sort()).toEqual(['dental:abscess', 'dental:abscess-penicillin-allergy']);
    const rest = list.slice(firstOther);
    const lastPersonal = rest.map((s) => s.scope).lastIndexOf('personal');
    const firstClinic = rest.map((s) => s.scope).indexOf('clinic');
    expect(lastPersonal).toBeLessThan(firstClinic);
  });

  it('soft-deletes a set (recorded) and hides it everywhere', async () => {
    const made = await createSet(ctx.doctorToken, { name: 'Short-lived', items: [await line()] });
    const id = made.body.data.id as string;
    expect((await request(app).delete(`${API}/prescription-sets/${id}`).set(bearer(ctx.doctorToken))).status).toBe(200);
    expect((await prisma.prescriptionSet.findUniqueOrThrow({ where: { id } })).deleted_at).not.toBeNull();
    expect((await sets(ctx.doctorToken)).body.data.map((s: { id: string }) => s.id)).not.toContain(id);
    expect(await waitForAudit({ entity_type: 'prescription_set', action: 'delete', entity_id: id })).not.toBeNull();
  });

  it('refuses the roles without Prescriptions Write or Drug Catalog Write, and answers 404 to another clinic', async () => {
    for (const token of [ctx.assistantToken, ctx.receptionistToken, ctx.accountantToken]) expect((await sets(token)).status).toBe(403);
    const mine = await createSet(ctx.doctorToken, { name: 'Private', items: [await line()] });
    const other = await createClinic('Other Sets Clinic');
    const { token } = await createUserWithRoles(app, { ...other, roleId: other.roles.owner, userId: '' }, ['owner']);
    expect((await request(app).put(`${API}/prescription-sets/${mine.body.data.id}`).set(bearer(token)).send({ name: 'x' })).status).toBe(404);
    expect((await request(app).delete(`${API}/prescription-sets/${mine.body.data.id}`).set(bearer(token))).status).toBe(404);
    expect((await sets(token)).body.data.map((s: { id: string }) => s.id)).not.toContain(mine.body.data.id);
  });
});
