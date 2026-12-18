import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';
import { isReservedGrant } from '../../src/config/permissions';

describe('role module (FR-011, spec §6 rule 2)', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  it('rejects a slug that is not lowercase snake_case', async () => {
    const res = await request(app)
      .post('/api/v1/roles')
      .set(bearer(token))
      .send({ name: 'Front Desk', slug: 'Front-Desk' });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(['slug']);
  });

  it('creates, lists, updates and deletes a custom role', async () => {
    const created = await request(app)
      .post('/api/v1/roles')
      .set(bearer(token))
      .send({ name: 'Front Desk', slug: 'front_desk', description: 'Reception' });
    expect(created.status).toBe(201);
    expect(created.body.message).toBe(msg('messages.role_created'));
    const id = created.body.data.id as string;

    const list = await request(app).get('/api/v1/roles').set(bearer(token));
    expect((list.body.data as { slug: string }[]).map((r) => r.slug).sort()).toEqual(
      ['accountant', 'admin', 'assistant', 'doctor', 'front_desk', 'owner', 'receptionist']
    );

    const updated = await request(app).put(`/api/v1/roles/${id}`).set(bearer(token)).send({ name: 'Reception Desk' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.name).toBe('Reception Desk');

    const removed = await request(app).delete(`/api/v1/roles/${id}`).set(bearer(token));
    expect(removed.status).toBe(200);
    expect(removed.body.message).toBe(msg('messages.role_deleted'));
  });

  it('copies the grants of another role on create (S003-3b, FR-023)', async () => {
    const roles = (await request(app).get('/api/v1/roles').set(bearer(token))).body.data as { id: string; slug: string; permissions: { resource: string; action: string; scope: string }[] }[];
    const key = (p: { resource: string; action: string; scope: string }) => `${p.resource}:${p.action}:${p.scope}`;
    const assistant = roles.find((r) => r.slug === 'assistant')!;
    const owner = roles.find((r) => r.slug === 'owner')!;

    const copy = await request(app).post('/api/v1/roles').set(bearer(token)).send({ name: 'Assistant 2', slug: 'assistant_2', copy_from_role_id: assistant.id });
    expect(copy.status).toBe(201);
    expect(assistant.permissions.length).toBeGreaterThan(0);
    expect((copy.body.data.permissions as typeof assistant.permissions).map(key).sort()).toEqual(assistant.permissions.map(key).sort());
    expect(copy.body.data.is_system).toBe(false);

    // Creates carry no diff (the middleware only diffs updates); the entry itself is recorded.
    await waitForAudit({ entity_type: 'role', entity_id: copy.body.data.id, action: 'create' });

    const fromOwner = await request(app).post('/api/v1/roles').set(bearer(token)).send({ name: 'Owner copy', slug: 'owner_copy', copy_from_role_id: owner.id });
    expect(fromOwner.status).toBe(201);
    // MVP v1.29 §6 rule 26 (audit AUD-19) + audit SEC-02 / G8: the reserved grants are not copied - the Owner-only resources (Subscription, Support
    // Access, Clinic data), the Owner-only pairs (organization:write, domains:write, einvoicing:manage) and the system-role pairs (audit_logs:read).
    const ownerGrants = owner.permissions.filter((p) => !isReservedGrant(p.resource, p.action));
    expect(ownerGrants.length).toBeLessThan(owner.permissions.length);
    expect((fromOwner.body.data.permissions as typeof owner.permissions).map(key).sort()).toEqual(ownerGrants.map(key).sort());
    const edited = await request(app).put(`/api/v1/roles/${fromOwner.body.data.id}`).set(bearer(token)).send({ name: 'Owner copy 2' });
    expect(edited.status).toBe(200);

    const plain = await request(app).post('/api/v1/roles').set(bearer(token)).send({ name: 'Empty', slug: 'empty_role' });
    expect(plain.body.data.permissions).toEqual([]);
  });

  it('answers 404 for a source role of another organisation and 400 for a bad id', async () => {
    const otherOrg = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Org' } });
    const foreign = await prisma.role.create({ data: { organization_id: otherOrg.id, name: 'Foreign', slug: 'foreign' } });
    const res = await request(app).post('/api/v1/roles').set(bearer(token)).send({ name: 'Nope', slug: 'nope', copy_from_role_id: foreign.id });
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.role_not_found'));
    const bad = await request(app).post('/api/v1/roles').set(bearer(token)).send({ name: 'Nope', slug: 'nope', copy_from_role_id: 'x' });
    expect(bad.status).toBe(400);
  });

  it('refuses to delete a system role', async () => {
    const res = await request(app).delete(`/api/v1/roles/${ctx.roleId}`).set(bearer(token));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ status: 'error', message: msg('errors.system_role_locked') });
  });

  it('refuses to change the slug of a system role but allows other edits', async () => {
    const renamed = await request(app).put(`/api/v1/roles/${ctx.roleId}`).set(bearer(token)).send({ slug: 'boss' });
    expect(renamed.status).toBe(409);
    expect(renamed.body.message).toBe(msg('errors.system_role_locked'));

    const same = await request(app)
      .put(`/api/v1/roles/${ctx.roleId}`)
      .set(bearer(token))
      .send({ slug: 'owner', description: 'Full access' });
    expect(same.status).toBe(200);
    expect(same.body.data.description).toBe('Full access');
  });

  it('returns 404 for an unknown role', async () => {
    const res = await request(app).put('/api/v1/roles/00000000-0000-4000-8000-000000000000').set(bearer(token)).send({ name: 'x' });
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.role_not_found'));
  });
});
