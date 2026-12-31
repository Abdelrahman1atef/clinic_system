import os from 'os';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, createUserWithRoles, bearer, sameSite, provisionRoles, type SeededContext } from '../setup/auth';
import { LocalFileStorage, setStorage, storage } from '../../src/shared/storage';
import { cacheKey } from '../../src/shared/cache';
import { outbox } from '../../src/shared/mailer';
import { bustStatus } from '../../src/shared/tenant-status';
import { deletionOrder } from '../../src/shared/tenant-tables';
import * as deletionService from '../../src/modules/tenant-deletion/tenant-deletion.service';
import * as deletionRepo from '../../src/modules/tenant-deletion/tenant-deletion.repository';
import { changeStatus, moveStatus } from '../../src/modules/platform-tenant/platform-tenant.service';
import { startAudit, waitForAudit } from '../setup/audit';
import { createAdmin } from '../setup/platform';

/**
 * 034 (T012; MVP v1.30 §25 L5–L10): deleting a cancelled clinic — scheduled after the retention period, confirmed by an
 * Owner with the address name and a copy, withdrawn, cancelled by reactivation, reminded, executed with files first,
 * leaving a tombstone, anonymised staff and nothing of the clinic's content, and never touching another clinic.
 */
const API = '/api/v1/tenant-deletion';
const DAY = 24 * 60 * 60 * 1000;
const store = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-deletion-store-'));
const meta = { ip_address: null, user_agent: null };
// A real platform owner: the audit entries name the operator (impersonator_id is a foreign key).
let adminId: string = crypto.randomUUID();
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
  await startAudit();
  adminId = (await createAdmin()).id;
  a = await seedOrgBranchAdmin();
  await prisma.user.update({ where: { id: a.userId }, data: { license_number: 'LIC-1', specialty: 'Endodontics', mfa_enrolled_at: new Date(), totp_last_step: BigInt(1) } });
  ownerToken = await loginAs(app);
  const doctor = await createUserWithRoles(app, a, ['doctor']);
  doctorToken = doctor.token;
  const patient = await prisma.patient.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, first_name: 'Sara', last_name: 'Ali', patient_number: 'P-0001', phone: '+966500000001' } as never });
  fileKey = `${a.organizationId}/${patient.id}/2026/doc-1.pdf`;
  await storage().put(fileKey, Buffer.from('%PDF-1.4 clinic A'), 'application/pdf');
  await prisma.document.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, patient_id: patient.id, uploaded_by: a.userId, file_name: 'xray.pdf', file_path: fileKey, mime_type: 'application/pdf', file_size: 17, category: 'xray', title: 'X-ray' } as never });
  const encounter = await prisma.encounter.create({
    data: { branch_id: a.branchId, patient_id: patient.id, provider_id: doctor.userId, created_by: a.userId, encounter_number: 'ENC-DEL-1', encounter_date: new Date(), status: 'in_progress' },
  });
  const episode = await prisma.careEpisode.create({
    data: { organization_id: a.organizationId, branch_id: a.branchId, patient_id: patient.id, encounter_id: encounter.id,
      responsible_provider_id: doctor.userId, booked_provider_id: doctor.userId, financial_provider_id: doctor.userId },
  });
  const offer = await prisma.careEpisodeTransferOffer.create({
    data: { organization_id: a.organizationId, episode_id: episode.id, kind: 'provider', status: 'pending', from_user_id: doctor.userId,
      target_user_id: a.userId, initiated_by_id: doctor.userId, expected_revision: 1, idempotency_key: 'tenant-delete-offer',
      reason_category: 'clinical_continuity', reason: 'Clinic lifecycle erasure fixture', expires_at: new Date(Date.now() + DAY) },
  });
  await prisma.careEpisodeAssignmentHistory.create({
    data: { organization_id: a.organizationId, episode_id: episode.id, mode: 'initial_assignment', actor_id: a.userId,
      provider_after_id: doctor.userId, responsibility_revision: 1, offer_id: offer.id },
  });
  await prisma.careFinancialRequest.create({
    data: { organization_id: a.organizationId, branch_id: a.branchId, episode_id: episode.id, request_type: 'manual_credit',
      status: 'pending', payload: { patient_amount: '1.00' }, payload_hash: '0'.repeat(64), requester_id: doctor.userId,
      requester_grants: [], expected_episode_revision: 1, idempotency_key: 'tenant-delete-request', reason: 'Clinic lifecycle erasure fixture',
      expires_at: new Date(Date.now() + DAY) },
  });
  const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', slug: 'other-clinic' } });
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
    expect(await deletionService.remind(sevenBefore)).toMatchObject({ reminders: 1 });
    expect(await deletionService.remind(sevenBefore)).toMatchObject({ reminders: 0 });
    expect(await deletionService.remind(new Date(open.scheduled_for.getTime() - 5 * DAY))).toMatchObject({ reminders: 0 });
  });

  it('catches up a missed reminder (a day without a run, or a date less than 30 days away), once', async () => {
    const org = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Soon Clinic', slug: 'soon-clinic', status: 'cancelled', status_changed_at: new Date(Date.now() - 100 * DAY) } });
    const branch = await prisma.branch.create({ data: { organization_id: org.id, name: 'S', code: 'S1' } });
    const roles = await provisionRoles(org.id);
    await prisma.user.create({ data: { organization_id: org.id, branch_id: branch.id, email: 'owner@soon.test', password_hash: '!', first_name: 'Soon', last_name: 'Owner', user_roles: { create: [{ role_id: roles.owner }] } } });
    const row = await deletionService.schedule(org.id, { scheduled_for: isoDay(new Date(today().getTime() + 10 * DAY)), reason: 'Contract ended' }, adminId, meta);
    const at = (daysBefore: number) => new Date(new Date(`${row!.scheduled_for}T00:00:00.000Z`).getTime() - daysBefore * DAY + 3 * 60 * 60 * 1000);
    const mine = () => outbox.filter((m) => m.kind === 'lifecycle_deletion_reminder' && m.text.includes(row!.scheduled_for)).length;
    await deletionService.remind(at(10)); // the 30-day reminder, late
    expect(mine()).toBe(1);
    await deletionService.remind(at(9));
    expect(mine()).toBe(1);
    await deletionService.remind(at(6)); // the 7-day one, a day late
    expect(mine()).toBe(2);
    await prisma.tenantDeletion.update({ where: { id: row!.id }, data: { status: 'cancelled' } });
  });
});

describe('reactivation', () => {
  it('cancels an open deletion when the clinic comes back', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Back Clinic', slug: 'back-clinic', status: 'cancelled', status_changed_at: new Date(Date.now() - 100 * DAY) } });
    await deletionService.schedule(other.id, { scheduled_for: isoDay(today()), reason: 'Contract ended' }, adminId, meta);
    expect(await moveStatus(other.id, 'cancelled', 'active', 'Came back', null)).toBe(true);
    const rows = await prisma.tenantDeletion.findMany({ where: { organization_id: other.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'cancelled', cancelled_reason: 'reactivated' });
  });
});

describe('while a deletion runs', () => {
  const cancelledClinic = async (name: string, slug: string) => {
    const org = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name, slug, status: 'cancelled', status_changed_at: new Date(Date.now() - 100 * DAY) } });
    const row = await deletionService.schedule(org.id, { scheduled_for: isoDay(today()), reason: 'Contract ended' }, adminId, meta);
    return { org, row: row! };
  };

  it("refuses the Owner's writes, even an export, until it ends", async () => {
    const open = await prisma.tenantDeletion.findFirstOrThrow({ where: { organization_id: a.organizationId, status: 'confirmed' } });
    await prisma.tenantDeletion.update({ where: { id: open.id }, data: { status: 'running' } });
    try {
      const res = await request(app).post('/api/v1/tenant-exports').set(bearer(ownerToken));
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({ code: 'organization_being_deleted' });
    } finally {
      await prisma.tenantDeletion.update({ where: { id: open.id }, data: { status: 'confirmed' } });
    }
  });

  it('keeps the clinic cancelled: no reactivation until it ends', async () => {
    const { org, row } = await cancelledClinic('Busy Clinic', 'busy-clinic');
    await prisma.tenantDeletion.update({ where: { id: row.id }, data: { status: 'running', step: 'files' } });
    await expect(changeStatus(org.id, 'reactivate', 'Came back', { id: adminId, role: 'platform_owner' })).rejects.toMatchObject({ status: 409, messageKey: 'errors.deletion_running' });
    expect(await moveStatus(org.id, 'cancelled', 'active', 'Paid', null)).toBe(false);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).status).toBe('cancelled');
    await prisma.tenantDeletion.update({ where: { id: row.id }, data: { status: 'cancelled', step: null } });
  });

  it('never runs on a clinic that is no longer cancelled (it cancels the deletion instead)', async () => {
    const { org, row } = await cancelledClinic('Revived Clinic', 'revived-clinic');
    const branch = await prisma.branch.create({ data: { organization_id: org.id, name: 'R', code: 'R1' } });
    await prisma.patient.create({ data: { organization_id: org.id, branch_id: branch.id, first_name: 'Still', last_name: 'Here', patient_number: 'P-0001', phone: '+966500000004' } as never });
    await prisma.tenantDeletion.update({ where: { id: row.id }, data: { status: 'confirmed', owner_confirmed_at: new Date(), owner_copy: 'kept_elsewhere' } });
    await setStatus(org.id, 'active');
    expect(await deletionService.execute(row.id, org.id, new Date())).toBeNull();
    expect(await prisma.patient.count({ where: { organization_id: org.id } })).toBe(1);
    expect((await prisma.tenantDeletion.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('cancelled');
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).status).toBe('active');
  });

  it('refuses a cancel that read the deletion just before the run took it', async () => {
    const { org, row } = await cancelledClinic('Race Clinic', 'race-clinic');
    const stale = await prisma.tenantDeletion.findUniqueOrThrow({ where: { id: row.id } });
    await prisma.tenantDeletion.update({ where: { id: row.id }, data: { status: 'running', step: 'files' } });
    const spy = jest.spyOn(deletionRepo, 'findOpen').mockResolvedValueOnce({ ...stale, status: 'confirmed' });
    try {
      await expect(deletionService.cancel(org.id, 'Changed our mind', adminId, meta)).rejects.toMatchObject({ status: 409, messageKey: 'errors.deletion_not_open' });
    } finally {
      spy.mockRestore();
    }
    expect((await prisma.tenantDeletion.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('running');
    await prisma.tenantDeletion.update({ where: { id: row.id }, data: { status: 'cancelled', step: null } });
  });
});

describe('execution', () => {
  it('does not run an unconfirmed deletion', async () => {
    const pending = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Pending Clinic', slug: 'pending-clinic', status: 'cancelled', status_changed_at: new Date(Date.now() - 100 * DAY) } });
    const row = await deletionService.schedule(pending.id, { scheduled_for: isoDay(today()), reason: 'Contract ended' }, adminId, meta);
    expect(await deletionService.execute(row!.id, pending.id, new Date())).toBeNull();
    expect((await prisma.tenantDeletion.findFirstOrThrow({ where: { organization_id: pending.id } })).status).toBe('scheduled');
  });

  it('removes the clinic, keeps a tombstone and the staff anonymised, and leaves other clinics alone', async () => {
    // cached answers of both clinics (a report and a dashboard figure): the deleted clinic's are swept, the other's stay
    const cached = (orgId: string) => [cacheKey(orgId, 'report', 'revenue'), cacheKey(orgId, 'dashboard', 'x')];
    for (const key of [...cached(a.organizationId), ...cached(otherOrgId)]) await redis.set(key, '1', 'EX', 600);
    // #387: the monthly notice claim is a tenant row with no foreign key to the clinic, so its removal is the
    // classification's job (src/shared/tenant-tables.ts) rather than the database's - this is that job being done.
    await prisma.limitNoticeClaim.create({ data: { organization_id: a.organizationId, month: '2026-12', tag: 'stopped' } });
    await prisma.limitNoticeClaim.create({ data: { organization_id: otherOrgId, month: '2026-12', tag: 'stopped' } });
    const result = await deletionService.runDue(new Date());
    expect(result).toMatchObject({ completed: 1, failed: 0 });
    const done = await prisma.tenantDeletion.findFirstOrThrow({ where: { organization_id: a.organizationId, status: 'completed' } });
    expect(done.result_counts).toMatchObject({ files: 1, Patient: 1, Document: 1, users_anonymised: 2 });
    expect(await storage().open(fileKey)).toBeNull();
    expect(await prisma.patient.count({ where: { organization_id: a.organizationId } })).toBe(0);
    expect(await prisma.document.count({ where: { organization_id: a.organizationId } })).toBe(0);
    expect(await prisma.careEpisode.count({ where: { organization_id: a.organizationId } })).toBe(0);
    expect(await prisma.careEpisodeTransferOffer.count({ where: { organization_id: a.organizationId } })).toBe(0);
    expect(await prisma.careEpisodeAssignmentHistory.count({ where: { organization_id: a.organizationId } })).toBe(0);
    expect(await prisma.careFinancialRequest.count({ where: { organization_id: a.organizationId } })).toBe(0);
    expect(await prisma.limitNoticeClaim.count({ where: { organization_id: a.organizationId } })).toBe(0);
    expect(await prisma.limitNoticeClaim.count({ where: { organization_id: otherOrgId } })).toBe(1);
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: a.organizationId } });
    expect(org).toMatchObject({ status: 'deleted', name: 'Deleted clinic', email: null });
    expect(org.deleted_at).not.toBeNull();
    const users = await prisma.user.findMany({ where: { organization_id: a.organizationId } });
    // 064: the address is optional in the schema; a member left without one after deletion fails this assertion, loudly.
    expect(users.every((u) => (u.email ?? '').endsWith('@deleted.invalid') && u.status === 'inactive' && u.password_hash === '!deleted')).toBe(true);
    expect(users.every((u) => u.license_number === null && u.specialty === null && u.mfa_enrolled_at === null && u.totp_last_step === null)).toBe(true);
    expect(await prisma.organizationStatusChange.count({ where: { organization_id: a.organizationId, to_status: 'deleted' } })).toBe(1);
    expect(await prisma.patient.count({ where: { organization_id: otherOrgId } })).toBe(1);
    for (const key of cached(a.organizationId)) expect(await redis.exists(key)).toBe(0);
    for (const key of cached(otherOrgId)) expect(await redis.exists(key)).toBe(1);
    // §25 L20 / FR-033: the run is in the kept audit log, on behalf of the confirming Owner and the scheduling operator.
    const started = await waitForAudit({ organization_id: a.organizationId, entity_type: 'tenant_deletion', description: { contains: 'started' } });
    expect(started).toMatchObject({ action: 'delete', user_id: a.userId, impersonator_id: adminId });
    await waitForAudit({ organization_id: a.organizationId, entity_type: 'tenant_deletion', description: { contains: 'completed' } });
  });

  it('lets nobody back in', async () => {
    expect([401, 403]).toContain((await request(app).get('/api/v1/patients').set(bearer(ownerToken))).status);
    expect((await request(app).post('/api/v1/auth/login').set(sameSite()).send({ email: 'admin@test.clinic', password: 'Password123' })).status).not.toBe(200);
  });

  it('resumes a run that stopped part way', async () => {
    const half = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Half Clinic', slug: 'half-clinic', status: 'cancelled', status_changed_at: new Date(Date.now() - 100 * DAY) } });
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
