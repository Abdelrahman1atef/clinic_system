import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext, ADMIN_EMAIL, ADMIN_PASSWORD, sameSite, sessionCookieOf } from '../setup/auth';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';
import { resolveRoute } from '../../src/modules/audit/audit.constants';
import { ENTITY_TYPES } from '../../src/modules/audit/audit.registry';

/** Spec §17 — automatic capture of writes, auth events and sensitive reads (US1, SC-001, SC-002). */
describe('audit middleware', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await startAudit();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('records a login with the user as actor and entity, plus IP and user agent', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('User-Agent', 'jest-audit/1.0').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    const entry = await waitForAudit({ action: 'login', user_id: ctx.userId, user_agent: 'jest-audit/1.0' });
    expect(entry.entity_type).toBe('user');
    expect(entry.entity_id).toBe(ctx.userId);
    expect(entry.organization_id).toBe(ctx.organizationId);
    expect(entry.ip_address).toBeTruthy();
  });

  it('records a create with the new record id and no changes', async () => {
    const res = await request(app)
      .post('/api/v1/patients')
      .set(bearer(token))
      .send({ branch_id: ctx.branchId, first_name: 'Audit', last_name: 'Create', phone: '+966500001111', date_of_birth: '1990-01-01', gender: 'male' });
    expect(res.status).toBe(201);
    const entry = await waitForAudit({ action: 'create', entity_type: 'patient', entity_id: res.body.data.id });
    expect(entry.user_id).toBe(ctx.userId);
    expect(entry.branch_id).toBe(ctx.branchId);
    expect(entry.changes).toBeNull();
    expect(entry.description).toBe(`create patient ${res.body.data.id}`);
  });

  it('records an update with exactly the changed fields (before/after) and is asynchronous', async () => {
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-AUD-1', first_name: 'Diff', last_name: 'Case', phone: '+966500002222', city: 'Jeddah' },
    });
    // 079: the version is read from the row, not through a GET - a GET here would be audited as a read of a patient, and the case further
    // down this file counts exactly that.
    const version = (await prisma.patient.findUniqueOrThrow({ where: { id: patient.id } })).updated_at.toISOString();
    const res = await request(app).put(`/api/v1/patients/${patient.id}`).set(bearer(token)).send({ phone: '+966500003333', city: 'Riyadh', expected_updated_at: version });
    expect(res.status).toBe(200);
    // The write is queued: the row does not have to exist the instant the response returns.
    const immediately = await prisma.auditLog.count({ where: { action: 'update', entity_id: patient.id } });
    const entry = await waitForAudit({ action: 'update', entity_type: 'patient', entity_id: patient.id });
    expect(immediately).toBeLessThanOrEqual(1);
    expect(entry.changes).toEqual({
      phone: { before: '+966500002222', after: '+966500003333' },
      city: { before: 'Jeddah', after: 'Riyadh' },
    });
  });

  it('never stores password fields in changes', async () => {
    const res = await request(app).put(`/api/v1/users/${ctx.userId}`).set(bearer(token)).send({ password: 'NewStrong123', phone: '+966500004444' });
    expect(res.status).toBe(200);
    const entry = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: ctx.userId });
    const changes = entry.changes as Record<string, unknown>;
    expect(Object.keys(changes)).toEqual(['phone']);
    expect(JSON.stringify(entry)).not.toMatch(/password/);
    // 026 (R6, FR-005): setting a password revokes every session — including the one making this very request.
    // Sign in again with the new password to restore it (and give the rest of this file a fresh, valid `token`).
    token = await loginAs(app, ADMIN_EMAIL, 'NewStrong123');
    await request(app).put(`/api/v1/users/${ctx.userId}`).set(bearer(token)).send({ password: ADMIN_PASSWORD });
    token = await loginAs(app);
  });

  it('records role assignment as an update of the user with the roles diff', async () => {
    const target = await createUserWithRoles(app, ctx, ['doctor']);
    await request(app).put(`/api/v1/users/${target.userId}/roles`).set(bearer(token)).send({ role_ids: [ctx.roles.receptionist] });
    const entry = await waitForAudit({ action: 'update', entity_type: 'user', entity_id: target.userId });
    const changes = entry.changes as { roles: { before: { slug: string }[]; after: { slug: string }[] } };
    expect(changes.roles.before.map((r) => r.slug)).toEqual(['doctor']);
    expect(changes.roles.after.map((r) => r.slug)).toEqual(['receptionist']);
  });

  it('records a delete and a sensitive read of a patient, but not a list', async () => {
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-AUD-2', first_name: 'Read', last_name: 'Me', phone: '+966500005555' },
    });
    await request(app).get(`/api/v1/patients/${patient.id}`).set(bearer(token));
    await request(app).get('/api/v1/patients').set(bearer(token));
    await request(app).delete(`/api/v1/patients/${patient.id}`).set(bearer(token));
    const read = await waitForAudit({ action: 'read', entity_type: 'patient', entity_id: patient.id });
    expect(read.changes).toBeNull();
    await waitForAudit({ action: 'delete', entity_type: 'patient', entity_id: patient.id });
    expect(await expectNoAudit({ action: 'read', entity_type: 'patient', entity_id: { not: patient.id }, user_id: ctx.userId })).toBe(0);
  });

  it('records nothing for failed requests', async () => {
    const before = await prisma.auditLog.count();
    await request(app).post('/api/v1/patients').set(bearer(token)).send({ branch_id: ctx.branchId, first_name: '' });
    await request(app).put(`/api/v1/patients/00000000-0000-4000-8000-000000000000`).set(bearer(token)).send({ city: 'X', expected_updated_at: new Date().toISOString() });
    await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: 'wrong' });
    const receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
    await request(app).get('/api/v1/users').set(bearer(receptionist.token)); // 403
    await new Promise((r) => setTimeout(r, 400));
    const after = await prisma.auditLog.count();
    // Only the receptionist's login (a success) may have been added.
    expect(after - before).toBeLessThanOrEqual(1);
    expect(await prisma.auditLog.count({ where: { action: 'login', user_id: receptionist.userId } })).toBe(1);
  });

  // 013 K1: a search sent as POST is a read of a list — it was recorded as "create patient" (entity = the caller).
  it('does not record a patient search as a creation (K1)', async () => {
    const res = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ q: 'Audit' });
    expect(res.status).toBe(200);
    expect(await expectNoAudit({ action: 'create', entity_type: 'patient', entity_id: ctx.userId })).toBe(0);
    expect(resolveRoute('POST', '/api/v1/patients/search')).toBeNull();
    expect(resolveRoute('POST', '/api/v1/patients')?.action).toBe('create');
    expect(resolveRoute('POST', '/api/v1/documents/upload')?.action).toBe('create');
  });

  // 020 research R6: the intake service records its own entries (it knows the before and after values), so the
  // middleware must not also record `PUT /appointments/:id/intake` as an update of the appointment.
  it('leaves intake writes to the service and counts a visit-intake read as a read of the visit (020 R6)', () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect(resolveRoute('PUT', `/api/v1/appointments/${id}/intake`)).toBeNull();
    expect(resolveRoute('PUT', `/api/v1/encounters/${id}/intake`)).toBeNull();
    expect(resolveRoute('GET', `/api/v1/encounters/${id}/intake`)).toMatchObject({ action: 'read', entityType: 'encounter', id, needsBefore: false });
    expect(resolveRoute('GET', `/api/v1/appointments/${id}/intake`)).toBeNull();
    expect(ENTITY_TYPES).toContain('visit_intake');

    // Existing cases are unchanged.
    expect(resolveRoute('PUT', `/api/v1/appointments/${id}`)).toMatchObject({ action: 'update', entityType: 'appointment', id, needsBefore: true });
    expect(resolveRoute('POST', `/api/v1/appointments/${id}/check-in`)).toMatchObject({ action: 'update', entityType: 'appointment', id });
    expect(resolveRoute('GET', `/api/v1/appointments/${id}`)).toBeNull();
    expect(resolveRoute('PUT', `/api/v1/encounters/${id}`)).toMatchObject({ action: 'update', entityType: 'encounter', id });
    expect(resolveRoute('POST', `/api/v1/encounters/${id}/complete`)).toMatchObject({ action: 'update', entityType: 'encounter', id });
    expect(resolveRoute('POST', `/api/v1/encounters/${id}/diagnoses`)).toMatchObject({ action: 'create', entityType: 'diagnosis' });
    expect(resolveRoute('GET', `/api/v1/encounters/${id}`)).toMatchObject({ action: 'read', entityType: 'encounter', id });
    expect(resolveRoute('GET', `/api/v1/encounters/${id}/diagnoses`)).toBeNull();
    expect(resolveRoute('GET', `/api/v1/documents/${id}/download`)).toMatchObject({ action: 'read', entityType: 'document', id });
    expect(resolveRoute('GET', '/api/v1/follow-ups')).toBeNull();
  });

  // 022 review fixes 10-12: billing's financial reads, its self-audited writes and the removed invoice line.
  it('plans the billing entries: financial reads, self-audited plan invoices and refresh, the removed line kept', () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect(resolveRoute('GET', `/api/v1/patients/${id}/balance`)).toMatchObject({ action: 'read', entityType: 'patient', id });
    expect(resolveRoute('GET', `/api/v1/patients/${id}/outstanding`)).toMatchObject({ action: 'read', entityType: 'patient', id });
    expect(resolveRoute('GET', `/api/v1/treatment-plans/${id}/invoices`)).toMatchObject({ action: 'read', entityType: 'treatment_plan', id });
    expect(resolveRoute('GET', `/api/v1/invoices/${id}/credit-notes`)).toMatchObject({ action: 'read', entityType: 'invoice', id });
    expect(resolveRoute('GET', `/api/v1/insurance-companies/${id}/receivables`)).toMatchObject({ action: 'read', entityType: 'insurance_company', id });
    expect(resolveRoute('GET', `/api/v1/insurance-companies/${id}`)).toBeNull();
    expect(resolveRoute('POST', `/api/v1/treatment-plans/${id}/invoices`)).toBeNull();
    expect(resolveRoute('POST', `/api/v1/invoices/${id}/refresh`)).toBeNull();
    expect(resolveRoute('POST', '/api/v1/invoices')).toMatchObject({ action: 'create', entityType: 'invoice' });
    expect(resolveRoute('DELETE', `/api/v1/invoice-items/${id}`)).toMatchObject({ action: 'delete', entityType: 'invoice_item', id, needsBefore: true });
  });

  it('records logout (026 R2: self-audited from the cookie — no JWT on this route)', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const cookie = sessionCookieOf(login);
    await request(app).post('/api/v1/auth/logout').set('Cookie', cookie).set(sameSite()).send({});
    const entry = await waitForAudit({ action: 'logout', user_id: ctx.userId });
    expect(entry.entity_id).toBe(ctx.userId);
  });
});
