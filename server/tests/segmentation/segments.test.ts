import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg, msgWith, field } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';

/**
 * 024 T018 (MVP v1.19 §14 rule 9, research R5; contracts/endpoints.md *Segments*; spec US2): saved segments — name unique
 * in the organisation ignoring capitals among segments not deleted, re-evaluated whenever opened (count and time stored),
 * soft-deleted, organisation-wide; Segmentation Read lists and opens, Segmentation Write saves, edits and deletes;
 * writes audited by the middleware.
 */
describe('saved segments', () => {
  let ctx: SeededContext;
  let owner: string;
  let admin: string;
  let adminId: string;
  const others = {} as Record<'receptionist' | 'doctor' | 'assistant' | 'accountant', string>;
  let otherOrgSegmentId: string;
  let counter = 0;

  const create = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/segments').set(bearer(token)).send(body);
  const list = (token: string, query = '') => request(app).get(`/api/v1/segments${query}`).set(bearer(token));
  const getOne = (token: string, id: string, query = '') => request(app).get(`/api/v1/segments/${id}${query}`).set(bearer(token));
  const update = (token: string, id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/segments/${id}`).set(bearer(token)).send(body);
  const remove = (token: string, id: string) => request(app).delete(`/api/v1/segments/${id}`).set(bearer(token));
  const fieldErrors = (res: request.Response) => res.body.error as { field: string; message: string }[];

  const VIP = { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'vip' }] };

  const createPatient = async (number: string, tags: string[], marketing = false) => {
    counter += 1;
    const patient = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: number, first_name: number, last_name: 'Patient', phone: `+9665002${String(10_000 + counter).slice(-5)}`,
        gender: 'female', date_of_birth: parseDate('1985-05-05'), tags,
      },
    });
    if (marketing) await prisma.marketingConsent.create({ data: { patient_id: patient.id, marketing_opt_in: true } });
    return patient;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    owner = await loginAs(app);
    const adminUser = await createUserWithRoles(app, ctx, ['admin']);
    admin = adminUser.token;
    adminId = adminUser.userId;
    for (const slug of ['receptionist', 'doctor', 'assistant', 'accountant'] as const) others[slug] = (await createUserWithRoles(app, ctx, [slug])).token;
    await createPatient('S-1', ['VIP'], true);
    await createPatient('S-2', ['vip']);
    await createPatient('S-3', []);

    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other Clinic', email: 'other-segs@test.clinic', phone: '+966500000066' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTHER' } });
    const otherOwner = await prisma.user.create({
      data: { organization_id: other.id, branch_id: otherBranch.id, email: 'owner-other-segs@test.clinic', password_hash: 'x', first_name: 'Other', last_name: 'Owner' },
    });
    otherOrgSegmentId = (
      await prisma.savedSegment.create({ data: { organization_id: other.id, name: 'Shared name', filters: VIP, created_by: otherOwner.id } })
    ).id;
  });
  afterAll(disconnectDb);

  describe('POST /segments', () => {
    it('saves a segment with its count and returns it (201), audited as a create', async () => {
      const res = await create(owner, { name: '  VIP patients  ', description: 'Our loyal patients', filters: { logic: 'and', conditions: [{ field: 'tags', operator: 'contains', value: ' vip ' }] } });
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('messages.segment_saved'));
      const data = res.body.data;
      expect(Object.keys(data).sort()).toEqual(['counted_at', 'created_at', 'created_by', 'description', 'filters', 'id', 'name', 'patient_count', 'updated_at', 'updated_by']);
      expect(data).toMatchObject({
        name: 'VIP patients',
        description: 'Our loyal patients',
        filters: { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'vip' }] },
        patient_count: 2,
        created_by: { id: ctx.userId, name: 'Admin User', name_ar: null },
        updated_by: null,
      });
      expect(data.counted_at).toEqual(expect.any(String));
      const row = await waitForAudit({ action: 'create', entity_type: 'segment', entity_id: data.id });
      expect(row.user_id).toBe(ctx.userId);
    });

    it('refuses an empty or over-long name, an over-long description and an invalid filter (422)', async () => {
      const empty = await create(owner, { name: '   ', filters: VIP });
      expect(empty.status).toBe(422);
      expect(fieldErrors(empty)).toEqual([{ field: 'name', message: msgWith('validation.required', { field: field('name') }) }]);
      const long = await create(owner, { name: 'x'.repeat(121), filters: VIP });
      expect(fieldErrors(long)).toEqual([{ field: 'name', message: msgWith('validation.max_length', { field: field('name'), max: 120 }) }]);
      expect((await create(owner, { name: 'x'.repeat(120), filters: VIP })).status).toBe(201);
      const description = await create(owner, { name: 'Long description', description: 'd'.repeat(501), filters: VIP });
      expect(description.status).toBe(422);
      expect(fieldErrors(description)).toEqual([{ field: 'description', message: msgWith('validation.max_length', { field: field('description'), max: 500 }) }]);
      const filter = await create(owner, { name: 'Bad filter', filters: { conditions: [{ field: 'age', operator: 'gt', value: 'abc' }] } });
      expect(filter.status).toBe(422);
      expect(fieldErrors(filter)).toEqual([{ field: 'filters.conditions[0]', message: msg('segment.filter.invalid_value') }]);
      const missing = await create(owner, { name: 'No filter' });
      expect(missing.status).toBe(422);
      expect(fieldErrors(missing)).toEqual([{ field: 'filters', message: msg('segment.filter.invalid_value') }]);
    });

    it('ignores fields it does not take (no mass assignment)', async () => {
      const res = await create(owner, { name: 'Guarded', filters: VIP, patient_count: 999, organization_id: '00000000-0000-4000-8000-000000000000', created_by: adminId });
      expect(res.status).toBe(201);
      expect(res.body.data.patient_count).toBe(2);
      expect(res.body.data.created_by.id).toBe(ctx.userId);
      const row = await prisma.savedSegment.findUniqueOrThrow({ where: { id: res.body.data.id } });
      expect(row.organization_id).toBe(ctx.organizationId);
    });

    it('refuses a name already used in the organisation, ignoring capitals (409 on name)', async () => {
      expect((await create(owner, { name: 'Recall due', filters: VIP })).status).toBe(201);
      const taken = await create(admin, { name: 'RECALL DUE ', filters: VIP });
      expect(taken.status).toBe(409);
      expect(taken.body.message).toBe(msg('segment.name_taken'));
      expect(fieldErrors(taken)).toEqual([{ field: 'name', message: msg('segment.name_taken') }]);
    });

    it('lets a deleted segment’s name be used again, and another organisation’s names never clash', async () => {
      const first = await create(owner, { name: 'Reusable', filters: VIP });
      expect((await remove(owner, first.body.data.id)).status).toBe(200);
      expect((await create(owner, { name: 'reusable', filters: VIP })).status).toBe(201);
      expect((await create(owner, { name: 'Shared name', filters: VIP })).status).toBe(201);
    });
  });

  describe('GET /segments', () => {
    it('lists the organisation’s segments newest first with who created them, paged, deleted ones hidden', async () => {
      const res = await list(admin);
      expect(res.status).toBe(200);
      const { items, total, skip, take } = res.body.data;
      expect(take).toBe(25);
      expect(skip).toBe(0);
      const names = (items as { name: string }[]).map((s) => s.name);
      expect(names).not.toContain('Reusable');
      expect(names).toContain('reusable');
      expect(names).not.toContain(undefined);
      expect(total).toBe(names.length);
      const times = (items as { created_at: string }[]).map((s) => Date.parse(s.created_at));
      expect([...times].sort((a, b) => b - a)).toEqual(times);
      expect(items[0].created_by).toEqual({ id: ctx.userId, name: 'Admin User', name_ar: null });
      // Another organisation's segment is never listed.
      expect((items as { id: string }[]).map((s) => s.id)).not.toContain(otherOrgSegmentId);
    });

    it('searches by name ignoring capitals and pages with skip / take (≤ 100)', async () => {
      const found = await list(owner, '?q=recall');
      expect(found.status).toBe(200);
      expect((found.body.data.items as { name: string }[]).map((s) => s.name)).toEqual(['Recall due']);
      const page = await list(owner, '?take=2&skip=1');
      expect(page.body.data).toMatchObject({ skip: 1, take: 2 });
      expect(page.body.data.items).toHaveLength(2);
      expect((await list(owner, '?take=101')).status).toBe(422);
      expect((await list(owner, '?skip=-1')).status).toBe(422);
    });
  });

  describe('GET /segments/:id', () => {
    it('evaluates the segment now, stores the count and when, and returns a page of its patients with the marketing reach', async () => {
      const created = await create(owner, { name: 'Opened later', filters: VIP });
      const id = created.body.data.id as string;
      const before = await prisma.savedSegment.findUniqueOrThrow({ where: { id } });
      await createPatient('S-4', ['Vip ']);
      const res = await getOne(admin, id, '?take=2');
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id, name: 'Opened later', patient_count: 3 });
      expect(res.body.data.patients).toMatchObject({ total: 3, skip: 0, take: 2 });
      expect((res.body.data.patients.items as { patient_number: string }[]).map((p) => p.patient_number)).toEqual(['S-1', 'S-2']);
      expect(res.body.data.marketing).toEqual({ opted_in: 1, whatsapp: 1, sms: 1, email: 0 });
      const after = await prisma.savedSegment.findUniqueOrThrow({ where: { id } });
      expect(after.patient_count).toBe(3);
      expect(after.counted_at!.getTime()).toBeGreaterThanOrEqual(before.counted_at!.getTime());
      const second = await getOne(owner, id, '?skip=2');
      expect((second.body.data.patients.items as { patient_number: string }[]).map((p) => p.patient_number)).toEqual(['S-4']);
    });

    it('answers 404 for another organisation’s segment and 422 for an id that is not one', async () => {
      const foreign = await getOne(owner, otherOrgSegmentId);
      expect(foreign.status).toBe(404);
      expect(foreign.body.message).toBe(msg('segment.not_found'));
      expect((await update(owner, otherOrgSegmentId, { name: 'Mine now' })).status).toBe(404);
      expect((await remove(owner, otherOrgSegmentId)).status).toBe(404);
      expect((await getOne(owner, 'not-a-uuid')).status).toBe(422);
      expect((await update(owner, 'not-a-uuid', { name: 'x' })).status).toBe(422);
      expect((await remove(owner, 'not-a-uuid')).status).toBe(422);
    });
  });

  describe('PUT /segments/:id', () => {
    it('changes any of name, description and filters, stamps who changed it and recounts; audited with the diff', async () => {
      const created = await create(owner, { name: 'Editable', filters: VIP });
      const id = created.body.data.id as string;
      const renamed = await update(admin, id, { name: ' Edited ', description: 'Now described' });
      expect(renamed.status).toBe(200);
      expect(renamed.body.message).toBe(msg('messages.segment_saved'));
      expect(renamed.body.data).toMatchObject({ name: 'Edited', description: 'Now described', filters: created.body.data.filters, patient_count: 3 });
      expect(renamed.body.data.updated_by).toEqual({ id: adminId, name: 'admin User', name_ar: null });
      const entry = await waitForAudit({ action: 'update', entity_type: 'segment', entity_id: id });
      expect(entry.changes).toMatchObject({ name: { before: 'Editable', after: 'Edited' }, description: { before: null, after: 'Now described' } });
      expect(Object.keys(entry.changes as object)).not.toContain('created_by');

      const refiltered = await update(owner, id, { filters: { conditions: [] } });
      expect(refiltered.status).toBe(200);
      expect(refiltered.body.data).toMatchObject({ name: 'Edited', filters: { logic: 'AND', conditions: [] }, patient_count: 4 });

      const cleared = await update(owner, id, { description: null });
      expect(cleared.body.data.description).toBeNull();
    });

    it('refuses a taken name (409), an invalid filter and invalid lengths (422)', async () => {
      const created = await create(owner, { name: 'Second editable', filters: VIP });
      const id = created.body.data.id as string;
      const taken = await update(owner, id, { name: 'recall DUE' });
      expect(taken.status).toBe(409);
      expect(fieldErrors(taken)).toEqual([{ field: 'name', message: msg('segment.name_taken') }]);
      // Its own name, in other capitals, is not taken.
      expect((await update(owner, id, { name: 'SECOND editable' })).status).toBe(200);
      expect((await update(owner, id, { name: '' })).status).toBe(422);
      expect((await update(owner, id, { description: 'd'.repeat(501) })).status).toBe(422);
      const filter = await update(owner, id, { filters: { logic: 'XOR', conditions: [] } });
      expect(filter.status).toBe(422);
      expect(fieldErrors(filter)).toEqual([{ field: 'filters.logic', message: msg('segment.filter.invalid_logic') }]);
    });
  });

  describe('DELETE /segments/:id', () => {
    it('hides the segment (soft delete) — then 404 — audited with the record as it was', async () => {
      const created = await create(owner, { name: 'To delete', filters: VIP });
      const id = created.body.data.id as string;
      const res = await remove(admin, id);
      expect(res.status).toBe(200);
      expect(res.body.message).toBe(msg('messages.segment_deleted'));
      expect(Object.keys(res.body.data).sort()).toEqual(['deleted_at', 'id']);
      expect(res.body.data.id).toBe(id);
      const row = await prisma.savedSegment.findUniqueOrThrow({ where: { id } });
      expect(row.deleted_at).not.toBeNull();
      const entry = await waitForAudit({ action: 'delete', entity_type: 'segment', entity_id: id });
      expect(entry.changes).toMatchObject({ deleted_at: { before: null } });
      const gone = await getOne(owner, id);
      expect(gone.status).toBe(404);
      expect(gone.body.message).toBe(msg('segment.not_found'));
      expect((await update(owner, id, { name: 'Back' })).status).toBe(404);
      expect((await remove(owner, id)).status).toBe(404);
    });
  });

  describe('permissions (§20 Segmentation Read / Write)', () => {
    it.each(['receptionist', 'doctor', 'assistant', 'accountant'] as const)('refuses the %s every route (403)', async (slug) => {
      const segment = await prisma.savedSegment.findFirstOrThrow({ where: { organization_id: ctx.organizationId, deleted_at: null } });
      expect((await list(others[slug])).status).toBe(403);
      expect((await getOne(others[slug], segment.id)).status).toBe(403);
      expect((await create(others[slug], { name: `By ${slug}`, filters: VIP })).status).toBe(403);
      expect((await update(others[slug], segment.id, { name: `By ${slug}` })).status).toBe(403);
      expect((await remove(others[slug], segment.id)).status).toBe(403);
    });

    it('shows every segment of the organisation to every Segmentation Read holder (organisation-wide)', async () => {
      const byAdmin = await create(admin, { name: 'Saved by the admin', filters: VIP });
      const seen = await list(owner, '?q=saved by the admin');
      expect((seen.body.data.items as { id: string }[]).map((s) => s.id)).toEqual([byAdmin.body.data.id]);
      expect((await update(owner, byAdmin.body.data.id, { description: 'Edited by the owner' })).status).toBe(200);
    });
  });
});
