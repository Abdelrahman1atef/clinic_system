import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { zoneOffUtcDay } from '../setup/clinic-day';
import { dateInZone } from '../../src/shared/time';

/** 062 FR-031: the clinic's own audit-log export - the list's filters as a CSV file, Audit Logs Read only, recorded as an export, no value of a change in it. */
describe('GET /audit-logs?format=csv (062 FR-031)', () => {
  let ctx: SeededContext;
  let token: string;
  const zone = zoneOffUtcDay();
  const patientId = '11111111-1111-4111-8111-111111111111';

  const seed = (data: Record<string, unknown>) =>
    prisma.auditLog.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, user_id: ctx.userId, action: 'update', entity_type: 'patient', entity_id: patientId, description: 'seeded', ...data } as never,
    });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { timezone: zone } });
    token = await loginAs(app);
    await seed({ action: 'create', description: '=HYPERLINK("http://x")', changes: { first_name: { before: 'Secret Before', after: 'Secret After' } } });
    await seed({ action: 'read', description: 'a read' });
    const foreign = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Elsewhere' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: foreign.id, name: 'F', code: 'F' } });
    const foreignUser = await prisma.user.create({
      data: { organization_id: foreign.id, branch_id: foreignBranch.id, email: 'f@elsewhere.clinic', password_hash: 'x', first_name: 'F', last_name: 'U' },
    });
    await prisma.auditLog.create({ data: { organization_id: foreign.id, user_id: foreignUser.id, action: 'update', entity_type: 'patient', entity_id: patientId, description: 'foreign entry' } });
  });
  afterAll(disconnectDb);

  it('serves a CSV with the list\'s own columns, the fields a change touched and never their values', async () => {
    const res = await request(app).get('/api/v1/audit-logs?format=csv').set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/);
    expect(String(res.headers['content-disposition'])).toContain(`audit-log-${dateInZone(new Date(), zone)}.csv`);
    const lines = res.text.replace(/^﻿/, '').split('\r\n');
    // 064: the actor's staff code in the branch of the operation sits beside the actor.
    expect(lines[0]).toBe('Time,Actor,Staff code,Action,Record type,Record,Description,Source,Changed fields');
    expect(res.text).toContain('first_name');
    expect(res.text).not.toContain('Secret Before');
    expect(res.text).not.toContain('Secret After');
    // the formula guard, and no other clinic's entry
    expect(res.text).toContain("'=HYPERLINK");
    expect(res.text).not.toContain('foreign entry');
  });

  it('follows the list\'s filters', async () => {
    const res = await request(app).get('/api/v1/audit-logs?format=csv&action=read').set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.text).toContain('a read');
    expect(res.text).not.toContain('HYPERLINK');
  });

  it('is recorded as an export of the audit log', async () => {
    await request(app).get('/api/v1/audit-logs?format=csv').set(bearer(token));
    const row = await waitForAudit({ organization_id: ctx.organizationId, action: 'export', entity_type: 'audit_log' });
    expect(row.description).toContain('csv');
  });

  it('is refused to a user without Audit Logs Read', async () => {
    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    const res = await request(app).get('/api/v1/audit-logs?format=csv').set(bearer(doctor.token));
    expect(res.status).toBe(403);
  });

  it('refuses a format other than csv', async () => {
    const res = await request(app).get('/api/v1/audit-logs?format=pdf').set(bearer(token));
    expect(res.status).toBe(400);
  });
});
