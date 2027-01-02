import { prisma, resetDb, disconnectDb } from '../setup/db';
import * as os from 'os';
import * as path from 'path';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import * as service from '../../src/modules/device/device.service';
import { classifyRootError } from '../../src/modules/device/device.fingerprint';
import * as repo from '../../src/modules/device/device.repository';
import { runAsOrganization } from '../../src/shared/request-context';
import { bustStatus } from '../../src/shared/tenant-status';

/**
 * 079 WP-04 T132-01 (multi-device): the code that admits a machine, and the root it is told to trust.
 *
 * The two cases that decide whether this is a door or a hole are first: **a redeemed code cannot be redeemed again**, and **an expired one is
 * refused**. A pairing code that can be replayed is a door left open in every clinic that ever paired, and single use is held by the claim
 * (`updateMany where redeemed_at is null`) rather than by a check somebody could race.
 *
 * The third case is the reason the fingerprint is in the payload at all: what the machine is handed must be the fingerprint of the root the host
 * actually serves, so a name that resolves to the wrong machine is caught by the one value a hijacked name cannot fake.
 */
describe('079 WP-04 T132-01: pairing a second machine', () => {
  let ctx: SeededContext;
  const previousRoot = process.env.LOCAL_CA_ROOT;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    // The clinic's own root, as the web container writes it. A fixture certificate: the fingerprint is computed from the file, which is the
    // whole point - nothing here is stubbed to a constant.
    process.env.LOCAL_CA_ROOT = `${__dirname}/fixtures/clinic-root.pem`;
  });
  afterAll(async () => {
    if (previousRoot === undefined) delete process.env.LOCAL_CA_ROOT;
    else process.env.LOCAL_CA_ROOT = previousRoot;
    await disconnectDb();
  });
  afterEach(async () => {
    // Devices first: the code they were admitted with is the row the device points at, and neither cascades.
    await prisma.clinicDevice.deleteMany();
    await prisma.devicePairingCode.deleteMany();
  });

  it('cannot be redeemed twice', async () => {
    const minted = await service.mintCode(ctx.organizationId, ctx.userId);
    const first = await service.join({ code: minted.code, name: 'Reception 2' });
    expect(first.device.name).toBe('Reception 2');

    await expect(service.join({ code: minted.code, name: 'Reception 3' })).rejects.toThrow();
    // One machine, not two: the second exchange wrote nothing.
    expect(await prisma.clinicDevice.count({ where: { organization_id: ctx.organizationId } })).toBe(1);
  });

  it('refuses an expired code', async () => {
    const minted = await service.mintCode(ctx.organizationId, ctx.userId);
    // One millisecond past its life, and nothing else about the code has changed.
    const after = new Date(minted.expires_at.getTime() + 1);
    await expect(service.join({ code: minted.code, name: 'Late' }, after)).rejects.toThrow();
    expect(await prisma.clinicDevice.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
  });

  it('hands the machine the address and the fingerprint of the root the host serves', async () => {
    const minted = await service.mintCode(ctx.organizationId, ctx.userId);
    const joined = await service.join({ code: minted.code, name: 'Front desk' });
    // The same value `openssl x509 -fingerprint -sha256` prints for the clinic's root - so a person can check it by hand on the host.
    expect(joined.fingerprint).toBe(minted.fingerprint);
    expect(joined.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(joined.address).toBeTruthy();
    // And the device records what it was told to trust, so a rebuilt host is a visible change rather than a silent one.
    expect(joined.device.root_fingerprint).toBe(joined.fingerprint);
  });

  it('says the installation has no root when the setting is not there', async () => {
    // The hosted case, and the one the installer now restarts a clinic for: no LOCAL_CA_ROOT in the API's environment at all.
    const saved = process.env.LOCAL_CA_ROOT;
    delete process.env.LOCAL_CA_ROOT;
    try {
      const refusal = await service.mintCode(ctx.organizationId, ctx.userId).catch((error) => error);
      expect(refusal.messageKey).toBe('errors.pairing_unavailable');
    } finally {
      if (saved !== undefined) process.env.LOCAL_CA_ROOT = saved;
    }
  });

  it('says the root is missing when the setting names a file that is not there', async () => {
    // The gateway has not issued its authority, or the file was moved. The repair is the gateway, not a permission and not a restart.
    const saved = process.env.LOCAL_CA_ROOT;
    process.env.LOCAL_CA_ROOT = path.join(os.tmpdir(), `kelancare-no-root-${Date.now()}.pem`);
    try {
      const refusal = await service.mintCode(ctx.organizationId, ctx.userId).catch((error) => error);
      expect(refusal.messageKey).toBe('errors.pairing_root_missing');
    } finally {
      if (saved !== undefined) process.env.LOCAL_CA_ROOT = saved;
    }
  });

  it('says the certificate cannot be used when the setting names something that is not one', async () => {
    // Readable and not a certificate. A directory stands in for it here because it is refused the same way on every account, root included.
    const saved = process.env.LOCAL_CA_ROOT;
    process.env.LOCAL_CA_ROOT = os.tmpdir();
    try {
      const refusal = await service.mintCode(ctx.organizationId, ctx.userId).catch((error) => error);
      expect(refusal.messageKey).toBe('errors.pairing_root_invalid');
    } finally {
      if (saved !== undefined) process.env.LOCAL_CA_ROOT = saved;
    }
  });

  it('keeps a refusal by the file system apart from a missing file, which is the one an ACL produces', () => {
    // The Windows case this pair of sentences exists for: the certificate is there and `NT SERVICE\clinic-api` may not open it. A permission
    // refusal must not be answered as a missing file, and neither may be answered as "this installation has no root of its own".
    expect(classifyRootError(Object.assign(new Error('denied'), { code: 'EACCES' }))).toBe('denied');
    expect(classifyRootError(Object.assign(new Error('denied'), { code: 'EPERM' }))).toBe('denied');
    expect(classifyRootError(Object.assign(new Error('missing'), { code: 'ENOENT' }))).toBe('missing');
    expect(classifyRootError(new Error('not a certificate'))).toBe('invalid');
  });

  it('stores the code as a hash, so a database read hands nobody a working key', async () => {
    const minted = await service.mintCode(ctx.organizationId, ctx.userId);
    const rows = await prisma.devicePairingCode.findMany({ where: { organization_id: ctx.organizationId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].code_hash).toBe(repo.hashCode(minted.code));
    expect(rows[0].code_hash).not.toContain(minted.code);
  });

  it('refuses to mint on an installation with no root of its own', async () => {
    delete process.env.LOCAL_CA_ROOT;
    await expect(service.mintCode(ctx.organizationId, ctx.userId)).rejects.toThrow();
    process.env.LOCAL_CA_ROOT = `${__dirname}/fixtures/clinic-root.pem`;
  });

  it('holds single use in the claim itself, not only in the check before it', async () => {
    // The exchange reads the row and then claims it, and a sequential case can only prove the read. The claim is what holds the race - two
    // machines redeeming one code at the same moment - so it is exercised here on its own, with the service's check out of the way.
    const minted = await service.mintCode(ctx.organizationId, ctx.userId);
    const row = await prisma.devicePairingCode.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
    const first = await runAsOrganization(ctx.organizationId, () =>
      repo.redeem({ code_id: row.id, organization_id: ctx.organizationId, name: 'First', root_fingerprint: minted.fingerprint, at: new Date(), minted_by: ctx.userId })
    );
    expect(first).not.toBeNull();

    const second = await runAsOrganization(ctx.organizationId, () =>
      repo.redeem({ code_id: row.id, organization_id: ctx.organizationId, name: 'Second', root_fingerprint: minted.fingerprint, at: new Date(), minted_by: ctx.userId })
    );
    expect(second).toBeNull();
    expect(await prisma.clinicDevice.count({ where: { organization_id: ctx.organizationId } })).toBe(1);
  });

  /**
   * The registry completeness test proves a row exists; only reading the log back proves the row is true. This is the case that would have caught
   * an entry naming the Owner as the device: the entity id is the row that was written, and the actor is the person who wrote it.
   */
  /**
   * A suspended clinic is suspended. `/join` is mounted before `authenticate`, so the status middleware never sees this route - the code carries
   * the clinic, so the join asks the clinic's status itself. Without that read, a code minted in the 30 minutes before a suspension still admits a
   * machine afterwards, and writes a device row for a clinic that is not allowed to write anything.
   */
  it('refuses to admit a machine to a clinic that is suspended', async () => {
    const minted = await service.mintCode(ctx.organizationId, ctx.userId);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'suspended' } });
    await bustStatus(ctx.organizationId);
    try {
      await expect(service.join({ code: minted.code, name: 'Late laptop' })).rejects.toMatchObject({ status: 403 });
      expect(await prisma.clinicDevice.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'active' } });
      await bustStatus(ctx.organizationId);
    }
  });

  describe('what the audit log says', () => {
    // The log is append-only, so every assertion is scoped to the row this case wrote - a count of the table would pass on somebody else's entry.
    const entriesFor = (entity_type: string, entity_id: string) =>
      runAsOrganization(ctx.organizationId, () =>
        prisma.auditLog.findMany({ where: { organization_id: ctx.organizationId, entity_type, entity_id } })
      );

    it('records the mint against the pairing code it created, not against the Owner', async () => {
      const minted = await service.mintCode(ctx.organizationId, ctx.userId);
      const code = await prisma.devicePairingCode.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
      const entries = await entriesFor('device_pairing_code', code.id);
      expect(entries).toHaveLength(1);
      expect(entries[0].user_id).toBe(ctx.userId);
      expect(entries[0].action).toBe('create');
      // The entry names the code, never the person: an audit log that says the Owner is a device is a log nobody can read.
      expect(entries[0].entity_id).not.toBe(ctx.userId);
      expect(await entriesFor('clinic_device', ctx.userId)).toHaveLength(0);
      // Nothing joined yet: a code is an invitation, not a machine.
      expect(await prisma.clinicDevice.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
      expect(minted.code).toHaveLength(8);
    });

    it('records the join against the machine, with the code\'s minter as the actor', async () => {
      const minted = await service.mintCode(ctx.organizationId, ctx.userId);
      const joined = await service.join({ code: minted.code, name: 'Front desk' });
      const entries = await entriesFor('clinic_device', joined.device.id);
      expect(entries).toHaveLength(1);
      expect(entries[0].user_id).toBe(ctx.userId);
      expect(entries[0].action).toBe('create');
      expect(entries[0].description).toContain('minter');
    });
  });

  it('sets the expiry from the configured pairing TTL', async () => {
    const createdAt = new Date();
    const minted = await service.mintCode(ctx.organizationId, ctx.userId, createdAt);
    expect(minted.expires_at.getTime() - createdAt.getTime()).toBe(service.CODE_TTL_MS);
  });

  it('writes the configured lifetime into the pairing audit entry', async () => {
    await service.mintCode(ctx.organizationId, ctx.userId);
    const code = await prisma.devicePairingCode.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
    const entries = await runAsOrganization(ctx.organizationId, () =>
      prisma.auditLog.findMany({ where: { organization_id: ctx.organizationId, entity_type: 'device_pairing_code', entity_id: code.id } })
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].description).toContain(`with it for ${service.CODE_TTL_MS / 60_000} minutes`);
  });

});
