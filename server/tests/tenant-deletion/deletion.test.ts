import os from 'os';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, createUserWithRoles, bearer, sameSite, type SeededContext } from '../setup/auth';
import { LocalFileStorage, setStorage, storage } from '../../src/shared/storage';
import { outbox } from '../../src/shared/mailer';
import { bustStatus } from '../../src/shared/tenant-status';
import { deletionOrder } from '../../src/shared/tenant-tables';
import * as deletionService from '../../src/modules/tenant-deletion/tenant-deletion.service';
import { moveStatus } from '../../src/modules/platform-tenant/platform-tenant.service';

/**
 * 034 (T012; MVP v1.30 §25 L5–L10): deleting a cancelled clinic — scheduled after the retention period, confirmed by an
 * Owner with the address name and a copy, withdrawn, cancelled by reactivation, reminded, executed with files first,
 * leaving a tombstone, anonymised staff and nothing of the clinic's content, and never touching another clinic.
 */
const API = '/api/v1/tenant-deletion';
const DAY = 24 * 60 * 60 * 1000;
const store = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-deletion-store-'));
const meta = { ip_address: null, user_agent: null };
const adminId = crypto.randomUUID();
let a: SeededContext;
let ownerToken: string;
let doctorToken: string;
let otherOrgId: string;
let fileKey: string;

const isoDay = (at: Date) => at.toISOString().slice(0, 10);
const today = () => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));

const setStatus = async (organization_id: string, status: 'active' | 'cancelled', changedDaysAgo = 0) => {
  await prisma.organization.update({ where: { id: organization_id }, data: { status, status_changed_at: new Date(Date.now() - changedDaysAgo * DAY) } });
  await bustStatus(organization_id);
};

beforeAll(async () => {
  setStorage(new LocalFileStorage(store));
  await resetDb();
  a = await seedOrgBranchAdmin();
  ownerToken = await loginAs(app);
  doctorToken = (await createUserWithRoles(app, a, ['doctor'])).token;
  const patient = await prisma.patient.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, first_name: 'Sara', last_name: 'Ali', patient_number: 'P-0001', phone: '+966500000001' } as never });
  fileKey = `${a.organizationId}/${patient.id}/2026/doc-1.pdf`;
  await storage().put(fileKey, Buffer.from('%PDF-1.4 clinic A'), 'application/pdf');
  await prisma.document.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, patient_id: patient.id, uploaded_by: a.userId, file_name: 'xray.pdf', file_path: fileKey, mime_type: 'application/pdf', file_size: 17, category: 'xray', title: 'X-ray' } as never });
  const other = await prisma.organization.create({ data: { name: 'Other Clinic', slug: 'other-clinic' } });
  otherOrgId = other.id;
  const otherBranch = await prisma.branch.create({ data: { organization_id: otherOrgId, name: 'B', code: 'B1' } });
  await prisma.patient.create({ data: { organization_id: otherOrgId, branch_id: otherBranch.id, first_name: 'Foreign', last_name: 'Patient', patient_number: 'P-0001', phone: '+966500000002' } as never });
});
afterAll(async () => {
  setStorage(null);
  fs.rmSync(store, { recursive: true, force: true });
  await disconnectDb();
});
beforeEach(async () => {
  outbox.length = 0;
  const keys = await redis.keys('lifecycle:notice:*');
  if (keys.length) await redis.del(...keys);
});

describe('scheduling', () => {
  it('is only for a cancelled clinic', async () => {
    await expect(deletionService.schedule(a.organizationId, { scheduled_for: isoDay(today()), reason: 'Contract ended' }, adminId, meta)).rejects.toMatchObject({ status: 409, messageKey: 'errors.deletion_not_cancelled' });
  });

  it('never before the retention period ends', async () => {
    await setStatus(a.organizationId, 'cancelled');
    await expect(deletionService.schedule(a.organizationId, { scheduled_for: isoDay(today()), reason: 'Contract ended' }, adminId, meta)).rejects.toMatchObject({ status: 422, messageKey: 'errors.deletion_before_retention' });
  });

  it('schedules after the retention period and tells the Owner', async () => {
    await setStatus(a.organizationId, 'cancelled', 100);
    const row = await deletionService.schedule(a.organizationId, { scheduled_for: isoDay(today()), reason: 'Contract ended' }, adminId, meta);
    expect(row).toMatchObject({ status: 'scheduled', scheduled_for: isoDay(today()) });
    expect(outbox.filter((m) => m.kind === 'lifecycle_deletion_scheduled')).toHaveLength(1);
    await expect(deletionService.schedule(a.organizationId, { scheduled_for: isoDay(today()), reason: 'Again' }, adminId, meta)).rejects.toMatchObject({ status: 409, messageKey: 'errors.deletion_exists' });
  });
});

describe("the Owner's confirmation", () => {
  it('is for Owners only', async () => {
    expect((await request(app).get(API).set(bearer(doctorToken))).status).toBe(403);
    const res = await request(app).get(API).set(bearer(ownerToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ deletion: { status: 'scheduled' }, slug: expect.any(String), export_downloaded: false });
  });

  it('needs the exact address name and a real copy', async () => {
    const wrongSlug = await request(app).post(`${API}/confirm`).set(bearer(ownerToken)).send({ slug: 'not-it', copy: 'kept_elsewhere' });
    expect(wrongSlug.status).toBe(422);
    const slug = (await request(app).get(API).set(bearer(ownerToken))).body.data.slug as string;
    const noExport = await request(app).post(`${API}/confirm`).set(bearer(ownerToken)).send({ slug, copy: 'export_downloaded' });
    expect(noExport.status).toBe(422);
    const ok = await request(app).post(`${API}/confirm`).set(bearer(ownerToken)).send({ slug, copy: 'kept_elsewhere' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.deletion).toMatchObject({ status: 'confirmed', owner_copy: 'kept_elsewhere' });
  });

  it('can be withdrawn and given again', async () => {
    const res = await request(app).post(`${API}/withdraw`).set(bearer(ownerToken));
    expect(res.status).toBe(200);
    expect(res.body.data.deletion).toMatchObject({ status: 'scheduled', owner_copy: null });
    const slug = res.body.data.slug as string;
    expect((await request(app).post(`${API}/confirm`).set(bearer(ownerToken)).send({ slug, copy: 'kept_elsewhere' })).status).toBe(200);
  });
});

describe('reminders', () => {
  it('reminds 30, 7 and 1 days before, once each', async () => {
    const open = await prisma.tenantDeletion.findFirstOrThrow({ where: { organization_id: a.organizationId, status: 'confirmed' } });
    const sevenBefore = new Date(open.scheduled_for.getTime() - 7 * DAY + 3 * 60 * 60 * 1000);
    expect(await deletionService.remind(sevenBefore)).toEqual({ reminders: 1 });
    expect(await deletionService.remind(sevenBefore)).toEqual({ reminders: 0 });
    expect(await deletionService.remind(new Date(open.scheduled_for.getTime() - 5 * DAY))).toEqual({ reminders: 0 });
  });
});

describe('reactivation', () => {
  it('cancels an open deletion when the clinic comes back', async () => {
    const other = await prisma.organization.create({ data: { name: 'Back Clinic', slug: 'back-clinic', status: 'cancelled', status_changed_at: new Date(Date.now() - 100 * DAY) } });
    await deletionService.schedule(other.id, { scheduled_for: isoDay(today()), reason: 'Contract ended' }, adminId, meta);
    expect(await moveStatus(other.id, 'cancelled', 'active', 'Came back', null)).toBe(true);
    const rows = await prisma.tenantDeletion.findMany({ where: { organization_id: other.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'cancelled', cancelled_reason: 'reactivated' });
  });
});

describe('execution', () => {
  it('does not run an unconfirmed deletion', async () => {
    const pending = await prisma.organization.create({ data: { name: 'Pending Clinic', slug: 'pending-clinic', status: 'cancelled', status_changed_at: new Date(Date.now() - 100 * DAY) } });
    const row = await deletionService.schedule(pending.id, { scheduled_for: isoDay(today()), reason: 'Contract ended' }, adminId, meta);
    expect(await deletionService.execute(row!.id, pending.id, new Date())).toBeNull();
    expect((await prisma.tenantDeletion.findFirstOrThrow({ where: { organization_id: pending.id } })).status).toBe('scheduled');
  });

  it('removes the clinic, keeps a tombstone and the staff anonymised, and leaves other clinics alone', async () => {
    const result = await deletionService.runDue(new Date());
    expect(result).toMatchObject({ completed: 1, failed: 0 });
    const done = await prisma.tenantDeletion.findFirstOrThrow({ where: { organization_id: a.organizationId, status: 'completed' } });
    expect(done.result_counts).toMatchObject({ files: 1, Patient: 1, Document: 1, users_anonymised: 2 });
    expect(await storage().open(fileKey)).toBeNull();
    expect(await prisma.patient.count({ where: { organization_id: a.organizationId } })).toBe(0);
    expect(await prisma.document.count({ where: { organization_id: a.organizationId } })).toBe(0);
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: a.organizationId } });
    expect(org).toMatchObject({ status: 'deleted', name: 'Deleted clinic', email: null });
    expect(org.deleted_at).not.toBeNull();
    const users = await prisma.user.findMany({ where: { organization_id: a.organizationId } });
    expect(users.every((u) => u.email.endsWith('@deleted.invalid') && u.status === 'inactive' && u.password_hash === '!deleted')).toBe(true);
    expect(await prisma.organizationStatusChange.count({ where: { organization_id: a.organizationId, to_status: 'deleted' } })).toBe(1);
    expect(await prisma.patient.count({ where: { organization_id: otherOrgId } })).toBe(1);
  });

  it('lets nobody back in', async () => {
    expect([401, 403]).toContain((await request(app).get('/api/v1/patients').set(bearer(ownerToken))).status);
    expect((await request(app).post('/api/v1/auth/login').set(sameSite()).send({ email: 'admin@test.clinic', password: 'Password123' })).status).not.toBe(200);
  });

  it('resumes a run that stopped part way', async () => {
    const half = await prisma.organization.create({ data: { name: 'Half Clinic', slug: 'half-clinic', status: 'cancelled', status_changed_at: new Date(Date.now() - 100 * DAY) } });
    const branch = await prisma.branch.create({ data: { organization_id: half.id, name: 'H', code: 'H1' } });
    await prisma.patient.create({ data: { organization_id: half.id, branch_id: branch.id, first_name: 'Left', last_name: 'Over', patient_number: 'P-0001', phone: '+966500000003' } as never });
    const scheduled = await deletionService.schedule(half.id, { scheduled_for: isoDay(today()), reason: 'Contract ended' }, adminId, meta);
    const order = deletionOrder();
    const beforePatient = order[order.indexOf('Patient') - 1];
    await prisma.tenantDeletion.update({ where: { id: scheduled!.id }, data: { status: 'running', step: beforePatient, result_counts: { files: 0 } } });
    await deletionService.runDue(new Date());
    const done = await prisma.tenantDeletion.findUniqueOrThrow({ where: { id: scheduled!.id } });
    expect(done.status).toBe('completed');
    expect(done.result_counts).toMatchObject({ files: 0, Patient: 1 });
    expect(await prisma.patient.count({ where: { organization_id: half.id } })).toBe(0);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: half.id } })).status).toBe('deleted');
  });
});
