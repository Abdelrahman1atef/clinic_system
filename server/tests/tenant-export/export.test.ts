import os from 'os';
import path from 'path';
import fs from 'fs';
import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, createUserWithRoles, bearer, type SeededContext } from '../setup/auth';
import { LocalFileStorage, setStorage, storage } from '../../src/shared/storage';
import { readTarGz } from '../setup/tar-reader';
import * as exportService from '../../src/modules/tenant-export/tenant-export.service';
import { EXPORT_LIMITS } from '../../src/modules/tenant-export/tenant-export.builder';
import * as lifecycleQueue from '../../src/modules/lifecycle/lifecycle.queue';
import * as lifecycleNotices from '../../src/modules/lifecycle/lifecycle.notices';
import { bustStatus } from '../../src/shared/tenant-status';
import { createAdmin } from '../setup/platform';
import jwt from 'jsonwebtoken';
import * as authRepository from '../../src/modules/auth/auth.repository';
import { sessionIsLive } from '../../src/modules/auth/auth.service';

/**
 * 034 (T009; MVP v1.30 §25 L1–L4): the whole-clinic export — Owner only, one at a time, three a day, built with every
 * table and file of the clinic and nothing of another clinic, downloaded once per single-use link, expired and removed.
 */
const API = '/api/v1/tenant-exports';
const store = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-export-store-'));
let a: SeededContext;
let ownerToken: string;
let doctorToken: string;
let otherOrgId: string;

const readStream = async (stream: NodeJS.ReadableStream): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
};

beforeAll(async () => {
  setStorage(new LocalFileStorage(store));
  await resetDb();
  a = await seedOrgBranchAdmin();
  ownerToken = await loginAs(app);
  doctorToken = (await createUserWithRoles(app, a, ['doctor'])).token;
  // A patient with a document file in clinic A, and a second clinic with its own patient that must never appear.
  const patient = await prisma.patient.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, first_name: 'Sara', last_name: 'Ali', patient_number: 'P-0001', phone: '+966500000001' } as never });
  await storage().put(`${a.organizationId}/${patient.id}/2026/doc-1.pdf`, Buffer.from('%PDF-1.4 clinic A'), 'application/pdf');
  await prisma.document.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, patient_id: patient.id, uploaded_by: a.userId, file_name: 'xray.pdf', file_path: `${a.organizationId}/${patient.id}/2026/doc-1.pdf`, mime_type: 'application/pdf', file_size: 17, category: 'xray', title: 'X-ray' } as never });
  await prisma.document.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, patient_id: patient.id, uploaded_by: a.userId, file_name: 'gone.pdf', file_path: `${a.organizationId}/${patient.id}/2026/missing.pdf`, mime_type: 'application/pdf', file_size: 1, category: 'xray', title: 'Missing' } as never });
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
  const keys = await redis.keys('tenant-export:challenge:*');
  if (keys.length) await redis.del(...keys);
});

describe('requesting an export', () => {
  it('is for Owners only', async () => {
    expect((await request(app).get(API).set(bearer(doctorToken))).status).toBe(403);
    expect((await request(app).post(API).set(bearer(doctorToken))).status).toBe(403);
  });

  it('queues one export at a time', async () => {
    const first = await request(app).post(API).set(bearer(ownerToken));
    expect(first.status).toBe(202);
    expect(first.body.data).toMatchObject({ status: 'queued', requested_by: 'owner' });
    const second = await request(app).post(API).set(bearer(ownerToken));
    expect(second.status).toBe(409);
    expect(second.body.error).toMatchObject({ code: 'tenant_export_in_progress' });
    await prisma.tenantExport.updateMany({ where: { organization_id: a.organizationId }, data: { status: 'failed' } });
  });

  it('allows three a day per Owner', async () => {
    for (let i = 0; i < 2; i += 1) {
      expect((await request(app).post(API).set(bearer(ownerToken))).status).toBe(202);
      await prisma.tenantExport.updateMany({ where: { organization_id: a.organizationId, status: 'queued' }, data: { status: 'failed' } });
    }
    const fourth = await request(app).post(API).set(bearer(ownerToken));
    expect(fourth.status).toBe(429);
    await prisma.tenantExport.deleteMany({ where: { organization_id: a.organizationId } });
  });

  it('stays open while the clinic is suspended', async () => {
    await prisma.organization.update({ where: { id: a.organizationId }, data: { status: 'suspended' } });
    await bustStatus(a.organizationId);
    expect((await request(app).post(API).set(bearer(ownerToken))).status).toBe(202);
    await prisma.organization.update({ where: { id: a.organizationId }, data: { status: 'active' } });
    await bustStatus(a.organizationId);
    await prisma.tenantExport.deleteMany({ where: { organization_id: a.organizationId } });
  });
});

describe('building and downloading', () => {
  let exportId: string;

  it('builds an archive of the clinic only, with files and a manifest, and no secrets', async () => {
    exportId = (await request(app).post(API).set(bearer(ownerToken))).body.data.id;
    await exportService.runExport(exportId);
    const row = await prisma.tenantExport.findUniqueOrThrow({ where: { id: exportId } });
    expect(row).toMatchObject({ status: 'ready', progress: 100 });
    expect(row.expires_at!.getTime() - row.ready_at!.getTime()).toBe(24 * 60 * 60 * 1000);
    const opened = await storage().open(row.storage_key!);
    const entries = readTarGz(await readStream(opened!.stream));
    const names = entries.map((e) => e.path);
    expect(names[0]).toBe('README.txt');
    expect(names[names.length - 1]).toBe('manifest.json');
    expect(names).toEqual(expect.arrayContaining(['data/patients.json', 'csv/patients.csv', 'data/organizations.json', 'data/audit_logs.json']));
    const patients = JSON.parse(entries.find((e) => e.path === 'data/patients.json')!.data.toString('utf8')) as Array<{ first_name: string; organization_id: string }>;
    expect(patients.map((p) => p.first_name)).toEqual(['Sara']);
    expect(patients.every((p) => p.organization_id === a.organizationId)).toBe(true);
    const file = entries.find((e) => e.path.startsWith('files/') && e.path.endsWith('doc-1.pdf'));
    expect(file?.data.toString()).toBe('%PDF-1.4 clinic A');
    const manifest = JSON.parse(entries.find((e) => e.path === 'manifest.json')!.data.toString('utf8'));
    expect(manifest).toMatchObject({ format_version: 1, files: 1, tables: expect.objectContaining({ patients: 1 }) });
    expect(manifest.missing_files).toHaveLength(1);
    const users = entries.find((e) => e.path === 'data/users.json')!.data.toString('utf8');
    expect(users).not.toMatch(/password_hash|totp_secret|recovery_codes/);
    expect(names.some((n) => n.includes('platform_audit_logs') || n.includes('leads'))).toBe(false);
    const all = entries.map((e) => e.data.toString('utf8')).join('\n');
    expect(all).not.toContain('Foreign');
    expect(all).not.toContain(otherOrgId);
  });

  it('hands a signed-in Owner a single-use link, and records the download', async () => {
    expect((await request(app).post(`${API}/${exportId}/download-link`).set(bearer(doctorToken))).status).toBe(403);
    const link = await request(app).post(`${API}/${exportId}/download-link`).set(bearer(ownerToken));
    expect(link.status).toBe(200);
    expect(link.body.data).toMatchObject({ expires_in: 300, url: expect.stringMatching(/^\/api\/v1\/tenant-exports\/download\?token=[A-Za-z0-9_-]{43}$/) });
    const first = await request(app).get(link.body.data.url).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(first.status).toBe(200);
    expect(first.headers['content-type']).toContain('application/gzip');
    expect(first.headers['content-disposition']).toContain('.tar.gz');
    expect((await request(app).get(link.body.data.url)).status).toBe(404);
    expect((await prisma.tenantExport.findUniqueOrThrow({ where: { id: exportId } })).download_count).toBe(1);
    expect(await exportService.hasDownloaded(a.organizationId)).toBe(true);
  });

  it('a link dies with the session that minted it (C1-17), and a revocation after the mint kills it too', async () => {
    // A second sign-in of the Owner is its own session; ending it must not touch the first one the later tests use.
    const second = await loginAs(app);
    const ses = (jwt.decode(second) as { ses: string }).ses;
    const link = await request(app).post(`${API}/${exportId}/download-link`).set(bearer(second));
    expect(link.status).toBe(200);
    await authRepository.endIdle(ses);
    expect((await request(app).get(link.body.data.url)).status).toBe(404);
    expect((await prisma.tenantExport.findUniqueOrThrow({ where: { id: exportId } })).download_count).toBe(1);

    const revoked = jest.spyOn(authRepository, 'revokedBefore').mockResolvedValue(5000);
    try {
      expect(await sessionIsLive('00000000-0000-4000-8000-000000000009', undefined, 4000)).toBe(false);
      expect(await sessionIsLive('00000000-0000-4000-8000-000000000009', undefined, 6000)).toBe(true);
    } finally {
      revoked.mockRestore();
    }
  });

  it('expires links after 24 hours and removes the archive after 7 days', async () => {
    const row = await prisma.tenantExport.findUniqueOrThrow({ where: { id: exportId } });
    await exportService.cleanup(new Date(row.ready_at!.getTime() + 25 * 60 * 60 * 1000));
    expect((await prisma.tenantExport.findUniqueOrThrow({ where: { id: exportId } })).status).toBe('expired');
    expect((await request(app).post(`${API}/${exportId}/download-link`).set(bearer(ownerToken))).status).toBe(410);
    await exportService.cleanup(new Date(row.ready_at!.getTime() + 8 * 24 * 60 * 60 * 1000));
    expect((await prisma.tenantExport.findUniqueOrThrow({ where: { id: exportId } })).removed_at).not.toBeNull();
    expect(await storage().open(row.storage_key!)).toBeNull();
  });
});

describe('archive details and failure paths (034 review)', () => {
  const build = async () => {
    const id = (await request(app).post(API).set(bearer(ownerToken))).body.data.id as string;
    await exportService.runExport(id);
    const row = await prisma.tenantExport.findUniqueOrThrow({ where: { id } });
    const entries = row.storage_key ? readTarGz(await readStream((await storage().open(row.storage_key))!.stream)) : [];
    const text = (name: string) => entries.find((e) => e.path === name)?.data.toString('utf8') ?? '';
    return { row, entries, text };
  };
  const clear = () => prisma.tenantExport.deleteMany({ where: { organization_id: a.organizationId } });

  beforeEach(clear);

  it('writes whole CSV files across pages (a row per line, one header, one BOM — also when the last page is empty)', async () => {
    const page = EXPORT_LIMITS.page;
    EXPORT_LIMITS.page = 2;
    try {
      for (const n of [2, 3]) {
        await prisma.patient.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, first_name: `Page${n}`, last_name: 'Row', patient_number: `P-000${n}`, phone: `+96650000010${n}` } as never });
      }
      const { row, text } = await build();
      expect(row.status).toBe('ready');
      for (const [table, rows] of [['patients', 3], ['roles', 6]] as const) {
        const csv = text(`csv/${table}.csv`);
        const lines = csv.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line !== '');
        expect(lines).toHaveLength(rows + 1);
        expect(lines.filter((line) => line.startsWith('id,'))).toHaveLength(1);
        expect(csv.match(/\uFEFF/g)).toHaveLength(1);
        expect(csv).not.toContain('\uFFFD');
      }
    } finally {
      EXPORT_LIMITS.page = page;
    }
  });

  it('never archives a file another clinic owns, even when a row of this clinic points at it (C1-11)', async () => {
    const foreignKey = `${otherOrgId}/someone/2026/secret.pdf`;
    await storage().put(foreignKey, Buffer.from('%PDF-1.4 clinic B secret'), 'application/pdf');
    const patient = await prisma.patient.findFirstOrThrow({ where: { organization_id: a.organizationId } });
    await prisma.document.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, patient_id: patient.id, uploaded_by: a.userId, file_name: 'pointer.pdf', file_path: foreignKey, mime_type: 'application/pdf', file_size: 24, category: 'xray', title: 'Pointer' } as never });
    const { row, entries } = await build();
    expect(row.status).toBe('ready');
    expect(entries.some((e) => e.data.toString().includes('clinic B secret'))).toBe(false);
    const manifest = JSON.parse(entries.find((e) => e.path === 'manifest.json')!.data.toString('utf8')) as { missing_files: string[] };
    // The selection already leaves a foreign key out (never reported, never read); the builder's own check is the second layer: storage refuses the key for this clinic.
    expect(manifest.missing_files).not.toContain(foreignKey);
    expect(await storage().open(foreignKey, { organizationId: a.organizationId })).toBeNull();
    const direct = await storage().open(foreignKey);
    expect(direct).not.toBeNull();
    direct?.stream.destroy(); // an open handle would block the next test's write of the same key on Windows
  });

  it('writes money as plain numbers in the CSV files', async () => {
    await prisma.service.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, name: 'Filling', default_price: '150.50' } });
    const csv = (await build()).text('csv/services.csv');
    expect(csv).toContain(',150.5,');
    expect(csv).not.toContain('"""');
  });

  it("counts only the Owners' own requests towards their three a day", async () => {
    const admin = await createAdmin();
    for (let i = 0; i < 3; i += 1) {
      await prisma.tenantExport.create({ data: { organization_id: a.organizationId, requested_by_admin_id: admin.id, status: 'failed' } });
    }
    expect((await request(app).post(API).set(bearer(ownerToken))).status).toBe(202);
  });

  it('never leaves an export queued forever: a failed hand-off to the queue fails it, and so does a stale one', async () => {
    const spy = jest.spyOn(lifecycleQueue, 'enqueueExport').mockRejectedValueOnce(new Error('queue unavailable'));
    try {
      expect((await request(app).post(API).set(bearer(ownerToken))).status).toBeGreaterThanOrEqual(500);
    } finally {
      spy.mockRestore();
    }
    expect((await prisma.tenantExport.findFirstOrThrow({ where: { organization_id: a.organizationId } })).status).toBe('failed');
    await clear();
    const stale = await prisma.tenantExport.create({ data: { organization_id: a.organizationId, requested_by_user_id: a.userId, status: 'preparing', created_at: new Date(Date.now() - 7 * 60 * 60 * 1000) } });
    await exportService.cleanup(new Date());
    expect((await prisma.tenantExport.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe('failed');
    expect((await request(app).post(API).set(bearer(ownerToken))).status).toBe(202);
  });

  it('keeps a ready export ready when the notice fails', async () => {
    const spy = jest.spyOn(lifecycleNotices, 'notifyClinic').mockRejectedValueOnce(new Error('bell down'));
    try {
      expect((await build()).row.status).toBe('ready');
    } finally {
      spy.mockRestore();
    }
  });

  it('takes only storage keys of the clinic itself (old free-text logo / avatar values are skipped)', async () => {
    const foreignKey = `${otherOrgId}/someone/2026/secret.pdf`;
    await storage().put(foreignKey, Buffer.from('%PDF-1.4 clinic B'), 'application/pdf');
    await prisma.organization.update({ where: { id: a.organizationId }, data: { logo: '/static/old-logo.png' } });
    await prisma.user.update({ where: { id: a.userId }, data: { avatar: foreignKey } });
    try {
      const { row, entries } = await build();
      expect(row.status).toBe('ready');
      expect(entries.some((e) => e.path.includes(otherOrgId) || e.path.includes('old-logo'))).toBe(false);
    } finally {
      await prisma.organization.update({ where: { id: a.organizationId }, data: { logo: null } });
      await prisma.user.update({ where: { id: a.userId }, data: { avatar: null } });
    }
  });
});
