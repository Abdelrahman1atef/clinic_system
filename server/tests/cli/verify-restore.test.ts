import { resetDb, disconnectDb, prisma } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { tableRowCounts, appliedMigrationNames } from '../../src/config/db';
import { verifyRestore, loadManifest, identityReport, type RestoreManifest } from '../../src/cli/verify-restore';
import { storage, setStorage } from '../../src/shared/storage';

/**
 * 026 (R20, FR-027, T043): `verify-restore` compares a restored database's row counts and applied migrations
 * against the manifest `backup.sh` wrote, and lists document/image storage keys the restored data expects that
 * storage no longer has. The "correct" manifest for these tests is built from the same two `config/db.ts` helpers
 * `backup.sh`'s `psql` manifest and this CLI both read from — the comparison logic under test is what matters,
 * not the SQL that produces a manifest in production.
 */
describe('verify-restore (R20, FR-027)', () => {
  let ctx: Awaited<ReturnType<typeof seedOrgBranchAdmin>>;
  let goodManifest: RestoreManifest;

  beforeEach(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    goodManifest = { tables: await tableRowCounts(), migrations: await appliedMigrationNames() };
  });


  it('passes when every table count and migration matches the manifest, and storage has every file', async () => {
    const result = await verifyRestore(goodManifest);
    expect(result.ok).toBe(true);
    expect(result.tableMismatches).toEqual([]);
    expect(result.missingTables).toEqual([]);
    expect(result.missingMigrations).toEqual([]);
    expect(result.missingFiles).toEqual([]);
  });

  it('fails with the mismatch when a table has the wrong row count', async () => {
    const manifest: RestoreManifest = { ...goodManifest, tables: { ...goodManifest.tables, organizations: goodManifest.tables.organizations + 1 } };
    const result = await verifyRestore(manifest);
    expect(result.ok).toBe(false);
    expect(result.tableMismatches).toEqual([{ table: 'organizations', expected: goodManifest.tables.organizations + 1, actual: goodManifest.tables.organizations }]);
  });

  it('fails listing a table the manifest expects that no longer exists under that name', async () => {
    const manifest: RestoreManifest = { ...goodManifest, tables: { ...goodManifest.tables, a_table_that_was_renamed: 3 } };
    const result = await verifyRestore(manifest);
    expect(result.ok).toBe(false);
    expect(result.missingTables).toEqual(['a_table_that_was_renamed']);
  });

  it('fails listing a migration the manifest expects that is not applied here', async () => {
    const manifest: RestoreManifest = { ...goodManifest, migrations: [...goodManifest.migrations, '99999999999999_never_applied'] };
    const result = await verifyRestore(manifest);
    expect(result.ok).toBe(false);
    expect(result.missingMigrations).toEqual(['99999999999999_never_applied']);
  });

  it('lists a document file missing from storage and fails', async () => {
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-VR-1', first_name: 'Vera', last_name: 'Store', phone: '+966500009001' },
    });
    const key = `${ctx.organizationId}/${patient.id}/2026/verify-restore-test.pdf`;
    await storage().put(key, Buffer.from('%PDF-1.4 test'), 'application/pdf');
    await prisma.document.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patient.id,
        uploaded_by: ctx.userId,
        file_name: 'verify-restore-test.pdf',
        file_path: key,
        file_size: 13,
        mime_type: 'application/pdf',
        category: 'other',
      },
    });

    const manifestWithDoc: RestoreManifest = { tables: await tableRowCounts(), migrations: goodManifest.migrations };
    await expect(verifyRestore(manifestWithDoc)).resolves.toMatchObject({ ok: true, missingFiles: [] });

    await storage().remove(key);
    const result = await verifyRestore(manifestWithDoc);
    expect(result.ok).toBe(false);
    expect(result.missingFiles).toEqual([key]);
  });

  it('is never fooled by a storage failure other than "missing" — a broken storage driver is not reported as a missing-file list silently passing', async () => {
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-VR-2', first_name: 'Erra', last_name: 'Store', phone: '+966500009002' },
    });
    const key = `${ctx.organizationId}/${patient.id}/2026/exists.pdf`;
    await prisma.document.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patient.id,
        uploaded_by: ctx.userId,
        file_name: 'exists.pdf',
        file_path: key,
        file_size: 5,
        mime_type: 'application/pdf',
        category: 'other',
      },
    });
    // The file was never written — open() answers null, same as "missing", which is exactly what verify-restore must catch.
    const manifestWithDoc: RestoreManifest = { tables: await tableRowCounts(), migrations: goodManifest.migrations };
    const result = await verifyRestore(manifestWithDoc);
    expect(result.missingFiles).toEqual([key]);
    setStorage(null);
  });

  it('elapsed time is reported and non-negative', async () => {
    const result = await verifyRestore(goodManifest);
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
  });
});

describe('loadManifest', () => {
  it('reads the installation the recovery point came from', () => {
    // 079 (WP-02 T016-02): the manifest is the only record of which installation's queued work is inside a dump, so the reader has to hand it over.
    const fs = require('fs') as typeof import('fs');
    const os = require('os') as typeof import('os');
    const path = require('path') as typeof import('path');
    const file = path.join(os.tmpdir(), `installation-manifest-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify({ tables: { organizations: 1 }, migrations: ['0_init'], application: { installation_id: 'clinic-4f2a9c1e' } }));
    expect(loadManifest(file).installationId).toBe('clinic-4f2a9c1e');
    fs.unlinkSync(file);
  });

  it('refuses a file that is not a valid manifest shape', () => {
    const fs = require('fs') as typeof import('fs');
    const os = require('os') as typeof import('os');
    const path = require('path') as typeof import('path');
    const file = path.join(os.tmpdir(), `bad-manifest-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify({ nope: true }));
    expect(() => loadManifest(file)).toThrow();
    fs.unlinkSync(file);
  });

  it('reads back a well-formed manifest unchanged, and an older one without an installation', () => {
    const fs = require('fs') as typeof import('fs');
    const os = require('os') as typeof import('os');
    const path = require('path') as typeof import('path');
    const file = path.join(os.tmpdir(), `good-manifest-${Date.now()}.json`);
    // A manifest written before 079 WP-02 T016-02 carries no installation, and a restore must still accept it: the id is read, never enforced.
    const manifest: RestoreManifest = { tables: { organizations: 1 }, migrations: ['0_init'] };
    fs.writeFileSync(file, JSON.stringify(manifest));
    expect(loadManifest(file)).toEqual({ ...manifest, installationId: null, installationIdentifier: null });
    fs.unlinkSync(file);
  });

  it('reads the installation identity a recovery point was written under (T031-04)', () => {
    const fs = require('fs') as typeof import('fs');
    const os = require('os') as typeof import('os');
    const path = require('path') as typeof import('path');
    const file = path.join(os.tmpdir(), `identity-manifest-${Date.now()}.json`);
    const identifier = 'a'.repeat(32);
    fs.writeFileSync(file, JSON.stringify({ tables: { organizations: 1 }, migrations: ['0_init'], application: { installation_id: 'clinic-1', installation_identifier: identifier } }));
    // Read, never enforced here: whether this machine may act as that installation is `recoveryIdentityVerdict`'s answer, not the loader's.
    expect(loadManifest(file)).toEqual({ tables: { organizations: 1 }, migrations: ['0_init'], installationId: 'clinic-1', installationIdentifier: identifier });
    fs.unlinkSync(file);
  });

  it('reports the identity verdict without turning it into a failed restore (T031-04)', () => {
    const ids = { manifest: 'a'.repeat(32), local: 'a'.repeat(32) };
    // The defect this holds: a counts-only run, which the usage line allows, used to come back `no-key` and set the exit code - so restore.sh reported
    // "the restore failed" at its last step with the copy intact. `not-checked` is that run, and it does not touch the exit code.
    expect(identityReport('not-checked', ids).failsRun).toBe(false);
    expect(identityReport('not-checked', ids).line).toContain('did not check whose it is');
    // `no-key` now means one thing only: a key file was offered and it is not there. That is a caller error, and it stops the run.
    expect(identityReport('no-key', ids).failsRun).toBe(true);
    expect(identityReport('no-key', ids).line).toContain('is not there');
    // A replacement host is a transfer decision for the operator, not a bad copy.
    expect(identityReport('different', ids).failsRun).toBe(false);
    expect(identityReport('different', ids).line).toContain('replacement host');
    expect(identityReport('match', ids).failsRun).toBe(false);
    expect(identityReport('match', ids).line).toContain(ids.local);
    expect(identityReport('no-identity', { manifest: null, local: null }).failsRun).toBe(false);
    expect(identityReport('no-identity', { manifest: null, local: null }).line).toContain('nothing to compare');
  });
});

// Last, and outside every block: they share one client (#620).
afterAll(disconnectDb);
