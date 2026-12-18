import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { TEST_DATABASE_URL } from '../setup/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { seal } from '../../src/shared/secret-box';
import { exportSnapshot, importSnapshot, assertSnapshotEnvironment } from '../../src/cli/db-snapshot';
import { ensureRoles } from '../../src/cli/db-roles';
import { env } from '../../src/config/env';
import { resetKeyCache } from '../../src/shared/secret-box';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { TarWriter } from '../../src/shared/tar';
import { unpackSnapshot } from '../../src/cli/db-snapshot-archive';

jest.setTimeout(180_000);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-codex-snapshot-test-'));
const archive = path.join(dir, 'snapshot.tar.gz');
const sourceFiles = path.join(dir, 'source-files');
const targetFiles = path.join(dir, 'target-files');
const database = 'clinic_system_codex_snapshot_test';
const targetUrl = new URL(TEST_DATABASE_URL);
targetUrl.pathname = `/${database}`;
const adminUrl = new URL(TEST_DATABASE_URL);
adminUrl.pathname = '/postgres';
const admin = new PrismaClient({ datasourceUrl: adminUrl.toString() });
const target = new PrismaClient({ datasourceUrl: targetUrl.toString() });
const originalKeyFile = env.PLATFORM_MASTER_KEY_FILE;

const freshTarget = async () => {
  await target.$disconnect();
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  await admin.$executeRawUnsafe(`CREATE DATABASE "${database}"`);
  const cli = path.resolve(__dirname, '../../node_modules/prisma/build/index.js');
  execFileSync(process.execPath, [cli, 'migrate', 'deploy'], {
    cwd: path.resolve(__dirname, '../..'), stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: targetUrl.toString(), DATABASE_MIGRATION_URL: targetUrl.toString() },
  });
  await ensureRoles(targetUrl.toString(), {});
};

beforeAll(freshTarget);
beforeEach(async () => {
  await resetDb();
  Object.assign(env, { PLATFORM_MASTER_KEY_FILE: originalKeyFile });
  resetKeyCache();
});
afterAll(async () => {
  Object.assign(env, { PLATFORM_MASTER_KEY_FILE: originalKeyFile });
  resetKeyCache();
  await target.$disconnect();
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  await admin.$disconnect();
  await disconnectDb();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('refuses production before opening a database or file', async () => {
  const saved = process.env.APP_ENV;
  process.env.APP_ENV = 'production';
  try {
    expect(() => assertSnapshotEnvironment()).toThrow(/production/);
    await expect(exportSnapshot({ ownerUrl: 'invalid', out: archive })).rejects.toThrow(/production/);
    await expect(importSnapshot({ ownerUrl: 'invalid', file: archive })).rejects.toThrow(/production/);
  } finally {
    if (saved === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = saved;
  }
});

it('refuses to import into a recovered installation, because un-freezing it is recovery-activate\'s job', async () => {
  // T039-01: a recovered installation is read-only until `recovery-activate` records who did it and why. An import records nothing, so it must
  // not be a way to un-freeze one - and it must not carry another installation's recovery state in over the top. The target holds one row of
  // its own before the attempt, so "the refusal changed nothing" is a statement about data that exists, not about an empty database.
  await freshTarget();
  const kept = await target.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Kept across the refused import', slug: 'kept-across-refusal' } });
  await target.$executeRawUnsafe(
    `UPDATE installation_states SET mode = 'recovered', armed_at = now(), session_epoch = now(), operator = 'rehearsal', reason = 'test' WHERE id = 'installation'`,
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-recovered-'));
  try {
    const archive = path.join(dir, 'recovered.tar.gz');
    await exportSnapshot({ ownerUrl: TEST_DATABASE_URL, out: archive });
    await expect(importSnapshot({ ownerUrl: targetUrl.toString(), file: archive })).rejects.toThrow(/recovered installation/i);
    // The refusal is what stopped it: the row that was there is untouched, the mode is untouched, and nothing else arrived.
    expect(await target.organization.findUniqueOrThrow({ where: { id: kept.id } })).toMatchObject({ name: 'Kept across the refused import', slug: 'kept-across-refusal' });
    expect(await target.organization.count()).toBe(1);
    expect(await target.user.count()).toBe(0);
    const state = await target.$queryRaw<{ mode: string }[]>`SELECT mode::text AS mode FROM installation_states WHERE id = 'installation'`;
    expect(state[0]?.mode).toBe('recovered');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    // Leave the target exactly as the next case expects it: freshly migrated and live.
    await freshTarget();
  }
});

it('exports all tables and imports into a fresh migrated database with exact values, active triggers, cycles and files', async () => {
  const ctx = await seedOrgBranchAdmin();
  await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Second clinic', slug: 'snapshot-second' } });
  await prisma.$executeRaw`INSERT INTO identities (id, email, updated_at)
    SELECT gen_random_uuid(), 'bulk-' || n || '@snapshot.test', now() FROM generate_series(1, 501) AS n`;
  await prisma.$executeRaw`INSERT INTO platform_settings (key, value) VALUES ('snapshot-precision',
    '{"number":9007199254740993.123456789,"array":[null,true]}'::jsonb)`;
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { max_discount_pct: '12.50' } });
  const room = await prisma.room.create({ data: { branch_id: ctx.branchId, name: 'Room', code: 'R1', type: 'exam' } });
  await prisma.user.update({ where: { id: ctx.userId }, data: { default_room_id: room.id } });
  const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'SN-1', first_name: 'Fictional', last_name: 'Patient', phone: '+966500000001' } });
  const visit = await prisma.encounter.create({ data: { branch_id: ctx.branchId, patient_id: patient.id, provider_id: ctx.userId, encounter_number: 'SN-V1', encounter_date: new Date('2026-11-24'), created_by: ctx.userId } });
  const procedure = await prisma.procedure.create({ data: { encounter_id: visit.id, patient_id: patient.id, provider_id: ctx.userId, name: 'Fictional service', tooth_surface: [], unit_price: '10.000', total_price: '10.000' } });
  const invoice = await prisma.invoice.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id, invoice_date: new Date('2026-11-24'), created_by: ctx.userId } });
  const item = await prisma.invoiceItem.create({ data: { invoice_id: invoice.id, procedure_id: procedure.id, description: 'Fictional service', unit_price: '10.000', total: '10.000' } });
  const credit = await prisma.creditNote.create({ data: { organization_id: ctx.organizationId, invoice_id: invoice.id, invoice_item_id: item.id, procedure_id: procedure.id, credit_number: 'SN-C1', reason: 'Fictional return', created_by: ctx.userId, patient_amount: '10.000' } });
  const approved = await prisma.procedureReturnRequest.create({ data: { organization_id: ctx.organizationId, invoice_id: invoice.id, invoice_item_id: item.id, procedure_id: procedure.id, kind: 'whole', reason: 'Fictional return', requested_by: ctx.userId, status: 'approved', decided_by: ctx.userId, decided_at: new Date(), credit_note_id: credit.id } });
  const legacy = await prisma.appointment.create({ data: { branch_id: ctx.branchId, patient_id: patient.id, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: 'SN-LEGACY', date: new Date('2026-10-01'), start_time: '09:00', end_time: '09:30', duration: 30, status: 'checked_in', check_in_time: new Date('2026-10-01T06:00:00Z') } });
  await prisma.appointment.update({ where: { id: legacy.id }, data: { ticket_number: null } });
  await prisma.encounter.update({ where: { id: visit.id }, data: { appointment_id: legacy.id } });
  const episode = await prisma.careEpisode.create({ data: {
    organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id,
    appointment_id: legacy.id, encounter_id: visit.id, responsible_provider_id: ctx.userId, booked_provider_id: ctx.userId,
  } });
  const beforeCounters = await prisma.sequenceCounter.findMany({ orderBy: { name: 'asc' } });
  const winner = await prisma.lead.create({ data: { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', source: 'manual', lawful_basis: 'consent', email: 'winner@snapshot.test' } });
  const merged = await prisma.lead.create({ data: { id: '00000000-0000-4000-8000-000000000001', source: 'manual', lawful_basis: 'consent', merged_into_id: winner.id } });
  const key = `${ctx.organizationId}/${patient.id}/2026/ملف.pdf`;
  fs.mkdirSync(path.dirname(path.join(sourceFiles, key)), { recursive: true });
  fs.writeFileSync(path.join(sourceFiles, key), Buffer.from('%PDF-1.4 fictional'));
  await prisma.document.create({ data: { branch_id: ctx.branchId, patient_id: patient.id, uploaded_by: ctx.userId, file_name: 'ملف.pdf', file_path: key, file_size: 19, mime_type: 'application/pdf', category: 'other' } });
  const adminId = randomUUID();
  await prisma.platformAdmin.create({ data: { id: adminId, name: 'Fictional Operator', email: 'operator@snapshot.test', role: 'platform_owner', status: 'active', created_by: adminId } });
  await prisma.platformPasskey.create({ data: { platform_admin_id: adminId, name: 'Fictional key', credential_id: 'fictional-key', public_key: Buffer.from([0, 128, 255]), sign_count: 9007199254740993n, transports: ['usb'] } });
  await prisma.auditLog.create({ data: { organization_id: ctx.organizationId, user_id: ctx.userId, action: 'create', entity_type: 'patient', entity_id: patient.id, description: 'Fictional fixture' } });
  await prisma.$executeRaw`UPDATE identities SET totp_last_step = 9007199254740993, updated_at = '2026-11-24 12:34:56.123456'::timestamp WHERE id = ${ctx.userId}::uuid`;
  const before = await prisma.$queryRaw<{ value: string }[]>`SELECT row_to_json(i)::text AS value FROM identities i ORDER BY id`;
  let edited = false;
  const exported = await exportSnapshot({ ownerUrl: TEST_DATABASE_URL, out: archive, files: true, uploadDir: sourceFiles,
    output: (line) => {
      if (edited || !line.startsWith('organizations:')) return;
      edited = true;
      // Force a same-count edit between staging parents and children; the archive must retain one consistent view.
      const code = `
        const { PrismaClient } = require('@prisma/client');
        const db = new PrismaClient({ datasourceUrl: process.env.SNAPSHOT_TEST_SOURCE });
        db.$transaction(async tx => {
          await tx.organization.update({ where: { id: process.argv[1] }, data: { name: 'After snapshot' } });
          await tx.user.update({ where: { id: process.argv[2] }, data: { first_name: 'After snapshot' } });
        }).finally(() => db.$disconnect()).catch(() => { process.exitCode = 1; });
      `;
      execFileSync(process.execPath, ['-e', code, ctx.organizationId, ctx.userId], {
        cwd: path.resolve(__dirname, '../..'), stdio: 'pipe', env: { ...process.env, SNAPSHOT_TEST_SOURCE: TEST_DATABASE_URL },
      });
    },
  });
  expect(exported.manifest.tables.organizations.rows).toBe(2);
  expect(exported.manifest.tables._prisma_migrations).toBeUndefined();
  const imported = await importSnapshot({ ownerUrl: targetUrl.toString(), file: archive, uploadDir: targetFiles });
  expect(imported.counts).toEqual(Object.fromEntries(Object.entries(exported.manifest.tables).map(([t, entry]) => [t, entry.rows])));
  expect(imported.rlsProblems).toEqual([]);
  expect(await target.$queryRaw`SELECT row_to_json(i)::text AS value FROM identities i ORDER BY id`).toEqual(before);
  expect((await target.user.findUniqueOrThrow({ where: { id: ctx.userId } })).default_room_id).toBe(room.id);
  expect((await target.user.findUniqueOrThrow({ where: { id: ctx.userId } })).first_name).toBe('Admin');
  expect((await target.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).name).toBe('Test Clinic');
  expect((await prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } })).first_name).toBe('After snapshot');
  expect((await target.platformAdmin.findUniqueOrThrow({ where: { id: adminId } })).created_by).toBe(adminId);
  expect((await target.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).max_discount_pct?.toFixed(2)).toBe('12.50');
  expect(fs.readFileSync(path.join(targetFiles, key))).toEqual(fs.readFileSync(path.join(sourceFiles, key)));
  const passkey = await target.platformPasskey.findFirstOrThrow();
  expect(passkey.public_key).toEqual(Buffer.from([0, 128, 255]));
  expect(passkey.sign_count).toBe(9007199254740993n);
  expect((await target.procedureReturnRequest.findUniqueOrThrow({ where: { id: approved.id } })).credit_note_id).toBe(credit.id);
  expect(await target.appointment.findUniqueOrThrow({ where: { id: legacy.id } })).toMatchObject({ ticket_number: null, check_in_time: legacy.check_in_time });
  expect(await target.encounter.findUniqueOrThrow({ where: { id: visit.id } })).toMatchObject({ appointment_id: legacy.id });
  expect(await target.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).toEqual(episode);
  expect(await target.sequenceCounter.findMany({ orderBy: { name: 'asc' } })).toEqual(beforeCounters);
  expect(await target.lead.findUniqueOrThrow({ where: { id: merged.id } })).toMatchObject({ email: null, phone: null, erased_at: null, merged_into_id: winner.id });
  expect(await target.$queryRaw`SELECT value::text FROM platform_settings WHERE key = 'snapshot-precision'`)
    .toEqual(await prisma.$queryRaw`SELECT value::text FROM platform_settings WHERE key = 'snapshot-precision'`);
  await expect(target.$executeRaw`DELETE FROM audit_logs`).rejects.toThrow();
  await expect(importSnapshot({ ownerUrl: targetUrl.toString(), file: archive })).rejects.toThrow(/not empty/);
  await expect(importSnapshot({ ownerUrl: targetUrl.toString(), file: archive, reset: true })).rejects.toThrow(/audit.*TRUNCATE.*fresh/i);
  expect(await target.organization.count()).toBe(2);
});

it('refuses mismatched migrations without changing the target', async () => {
  await seedOrgBranchAdmin();
  await exportSnapshot({ ownerUrl: TEST_DATABASE_URL, out: path.join(dir, 'migration.tar.gz') });
  const fake = '99999999999999_snapshot_test_only';
  const before = await target.organization.count();
  await target.$executeRaw`INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count) VALUES (${randomUUID()}, 'test', ${fake}, now(), 1)`;
  try {
    await expect(importSnapshot({ ownerUrl: targetUrl.toString(), file: path.join(dir, 'migration.tar.gz') })).rejects.toThrow(new RegExp(fake));
    expect(await target.organization.count()).toBe(before);
  } finally {
    await target.$executeRaw`DELETE FROM _prisma_migrations WHERE migration_name = ${fake}`;
  }
});

it('runs a complete CLI import with Redis/queue modules unavailable and application URLs unusable', async () => {
  await freshTarget();
  await seedOrgBranchAdmin();
  const file = path.join(dir, 'redis-free.tar.gz');
  await exportSnapshot({ ownerUrl: TEST_DATABASE_URL, out: file });
  const code = `
    const Module = require('node:module');
    const original = Module._load;
    Module._load = function (id, ...args) {
      if (id === 'ioredis' || id === 'bullmq') throw new Error('Redis/queues are unavailable');
      return original.call(this, id, ...args);
    };
    require('./src/cli/db-snapshot.ts').main(['import', '--file', process.argv[1]])
      .catch(() => { process.stderr.write('Snapshot CLI failed'); process.exitCode = 1; });
  `;
  const out = execFileSync(process.execPath, ['-r', 'tsx/cjs', '-e', code, file], {
    cwd: path.resolve(__dirname, '../..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_MIGRATION_URL: targetUrl.toString(),
      DATABASE_URL: 'postgresql://unusable@127.0.0.1:1/unusable',
      DATABASE_BYPASS_URL: 'postgresql://unusable@127.0.0.1:1/unusable', REDIS_URL: 'redis://127.0.0.1:1' },
  });
  expect(out).toContain('RLS check: OK');
  expect(out).toContain('restart the API to clear caches');
  expect(await target.organization.count()).toBe(1);
});

it('rejects checksum damage and archive path traversal before connecting to the target', async () => {
  await seedOrgBranchAdmin();
  const file = path.join(dir, 'integrity.tar.gz');
  const result = await exportSnapshot({ ownerUrl: TEST_DATABASE_URL, out: file });
  const stage = path.join(dir, 'integrity-stage');
  fs.mkdirSync(stage);
  const entries = await unpackSnapshot(file, stage);
  result.manifest.tables.organizations.sha256 = '0'.repeat(64);
  const damaged = path.join(dir, 'damaged.tar.gz');
  const gzip = createGzip();
  const done = pipeline(gzip, fs.createWriteStream(damaged));
  const tar = new TarWriter(gzip);
  await tar.addBuffer('manifest.json', Buffer.from(JSON.stringify(result.manifest)));
  for (const [name, entry] of entries) if (name !== 'manifest.json') {
    await tar.addStream(name, entry.size, fs.createReadStream(entry.file));
  }
  await tar.finish();
  await done;
  await expect(importSnapshot({ ownerUrl: 'invalid', file: damaged })).rejects.toThrow(/checksum mismatch: organizations/);
  const unsafe = path.join(dir, 'traversal.tar.gz');
  const badGzip = createGzip();
  const badDone = pipeline(badGzip, fs.createWriteStream(unsafe));
  const badTar = new TarWriter(badGzip);
  await badTar.addBuffer('../outside-snapshot', Buffer.from('unsafe'));
  await badTar.finish();
  await badDone;
  await expect(importSnapshot({ ownerUrl: 'invalid', file: unsafe })).rejects.toThrow(/unsafe file path/);
  expect(fs.existsSync(path.join(dir, 'outside-snapshot'))).toBe(false);
});

it('retains compatible factors and clears all sealed families for a different actual key with the same key id', async () => {
  await freshTarget();
  const ctx = await seedOrgBranchAdmin();
  const enrolled = new Date('2026-11-24T12:00:00Z');
  const factor = { ...seal('fictional factor', `identity:${ctx.userId}:totp`) };
  await prisma.identity.update({ where: { id: ctx.userId }, data: { totp_secret: factor, recovery_codes: ['fictional-recovery'], totp_last_step: 123n, mfa_enrolled_at: enrolled } });
  await prisma.user.update({ where: { id: ctx.userId }, data: { totp_secret: { ...factor, kid: 'retired-membership-key' }, recovery_codes: ['fictional-recovery'], mfa_enrolled_at: enrolled } });
  await prisma.platformAdmin.create({ data: { name: 'Fictional', email: 'factor@snapshot.test', role: 'platform_owner', status: 'active', totp_secret: factor, recovery_codes: ['fictional-recovery'], factor_enrolled_at: enrolled } });
  await prisma.tenantChannelSetting.create({ data: { organization_id: ctx.organizationId, channel: 'sms', provider: 'log', status: 'connected', credentials: { ...seal('fictional token', 'channel') } } });
  await prisma.savedPaymentMethod.create({ data: { organization_id: ctx.organizationId, provider: 'test', token_sealed: JSON.stringify(seal('fictional card token', 'card')), brand: 'test', last4: '0000', exp_month: 1, exp_year: 2030 } });
  await prisma.eInvoiceUnit.create({ data: { organization_id: ctx.organizationId, environment: 'sandbox', status: 'onboarded', common_name: 'Fictional', serial: 'SN', private_key_box: { ...seal('fictional signing key', 'unit') }, csr_pem: 'fictional', last_hash: 'hash' } });
  const file = path.join(dir, 'sealed.tar.gz');
  await exportSnapshot({ ownerUrl: TEST_DATABASE_URL, out: file });
  const same = await importSnapshot({ ownerUrl: targetUrl.toString(), file });
  expect(same.resetFactors).toEqual([]);
  expect((await target.identity.findUniqueOrThrow({ where: { id: ctx.userId } })).totp_secret).toEqual(factor);
  await freshTarget();
  // Reuse the source key id with different bytes: matching kid alone must never preserve an unreadable box.
  const keyFile = path.join(dir, 'different-master.json');
  fs.writeFileSync(keyFile, JSON.stringify({ keys: { [factor.kid]: randomBytes(32).toString('base64') } }));
  Object.assign(env, { PLATFORM_MASTER_KEY_FILE: keyFile });
  resetKeyCache();
  const different = await importSnapshot({ ownerUrl: targetUrl.toString(), file });
  expect(different.resetFactors).toEqual(expect.arrayContaining(['identities:admin@test.clinic', 'platform_admins:factor@snapshot.test']));
  expect(await target.identity.findUniqueOrThrow({ where: { id: ctx.userId } })).toMatchObject({ totp_secret: null, totp_last_step: null, recovery_codes: [], mfa_enrolled_at: null });
  expect(await target.user.findUniqueOrThrow({ where: { id: ctx.userId } })).toMatchObject({ totp_secret: null, mfa_enrolled_at: null });
  expect(await target.platformAdmin.findFirstOrThrow()).toMatchObject({ totp_secret: null, factor_enrolled_at: null, recovery_codes: [] });
  expect(await target.tenantChannelSetting.findFirstOrThrow()).toMatchObject({ credentials: null, status: 'not_connected' });
  expect(await target.savedPaymentMethod.findFirstOrThrow()).toMatchObject({ token_sealed: '', status: 'inactive' });
  expect(await target.eInvoiceUnit.findFirstOrThrow()).toMatchObject({ private_key_box: null, status: 'revoked' });
});

it('declares skipped tables and refuses unsafe document paths before writing an archive', async () => {
  const ctx = await seedOrgBranchAdmin();
  const file = path.join(dir, 'skipped.tar.gz');
  const result = await exportSnapshot({ ownerUrl: TEST_DATABASE_URL, out: file, skipAudit: true, skipEvents: true });
  expect(result.manifest.skipped).toEqual(['audit_logs', 'platform_audit_logs', 'site_events', 'lead_events']);
  expect(result.manifest.tables.audit_logs).toBeUndefined();
  const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'SN-2', first_name: 'Fictional', last_name: 'Patient', phone: '+966500000002' } });
  await prisma.document.create({ data: { branch_id: ctx.branchId, patient_id: patient.id, uploaded_by: ctx.userId, file_name: 'unsafe.pdf', file_path: '../outside.pdf', file_size: 1, mime_type: 'application/pdf', category: 'other' } });
  await expect(exportSnapshot({ ownerUrl: TEST_DATABASE_URL, out: path.join(dir, 'unsafe.tar.gz'), files: true, uploadDir: sourceFiles })).rejects.toThrow(/path/i);
  expect(fs.existsSync(path.join(dir, 'unsafe.tar.gz'))).toBe(false);
});
