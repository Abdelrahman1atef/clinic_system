/**
 * 026 (R20, FR-027, contracts/operations.md `verify-restore`): the second half of a restore — compares the
 * restored database's row counts per table and applied migrations against the manifest `backup.sh` wrote
 * alongside the dump, and lists document/image storage keys the restored data expects that the configured storage
 * no longer has. Prints a one-line summary and the elapsed time; exits non-zero on any mismatch.
 *
 *   node dist/cli/verify-restore.js <manifest.json>
 */
import fs from 'fs';
import prisma, { tableRowCounts, appliedMigrationNames, storageKeysInUse } from '../config/db';
import { storage } from '../shared/storage';
import { isImageKey } from '../shared/images';

export interface RestoreManifest {
  tables: Record<string, number>;
  migrations: string[];
  /** 079 (WP-02 T016-02): the installation the recovery point came from, when the manifest records one. */
  installationId?: string | null;
}

export interface VerifyRestoreResult {
  ok: boolean;
  tableMismatches: { table: string; expected: number; actual: number }[];
  missingTables: string[];
  extraTables: string[];
  missingMigrations: string[];
  extraMigrations: string[];
  missingFiles: string[];
  elapsedMs: number;
}

export const loadManifest = (filePath: string): RestoreManifest => {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<RestoreManifest>;
  if (!raw.tables || typeof raw.tables !== 'object' || !Array.isArray(raw.migrations)) {
    throw new Error(`${filePath} is not a valid manifest (expected { tables, migrations })`);
  }
  // Read, never enforced: a manifest written before this field existed has none, and a restore onto a machine with a different id is a step the
  // operator decides on, not a mismatch to fail on. The run sheet says what that step is.
  const application = (JSON.parse(fs.readFileSync(filePath, 'utf8')) as { application?: { installation_id?: string | null } }).application;
  return { tables: raw.tables, migrations: raw.migrations, installationId: application?.installation_id ?? null };
};

/** Every document/image key the restored data references that the configured storage cannot open. */
const findMissingFiles = async (): Promise<string[]> => {
  const { documents, images } = await storageKeysInUse();
  const keys = [...documents, ...images.filter((key) => isImageKey(key))];
  const target = storage();
  const missing: string[] = [];
  for (const key of keys) {
    const opened = await target.open(key);
    if (!opened) {
      missing.push(key);
      continue;
    }
    // Only existence matters here — close the stream without reading it. A stream destroyed before its
    // underlying file descriptor finished opening can still emit a late, harmless 'error' (e.g. ENOENT if the
    // file disappears a moment later); swallow it so it never becomes an unhandled exception.
    opened.stream.on('error', () => undefined);
    opened.stream.destroy();
  }
  return missing;
};

export const verifyRestore = async (manifest: RestoreManifest): Promise<VerifyRestoreResult> => {
  const started = Date.now();

  const actualCounts = await tableRowCounts();
  const tableMismatches: VerifyRestoreResult['tableMismatches'] = [];
  const missingTables: string[] = [];
  for (const [table, expected] of Object.entries(manifest.tables)) {
    if (!(table in actualCounts)) {
      missingTables.push(table);
      continue;
    }
    if (actualCounts[table] !== expected) tableMismatches.push({ table, expected, actual: actualCounts[table] });
  }
  const manifestTableNames = new Set(Object.keys(manifest.tables));
  const extraTables = Object.keys(actualCounts).filter((t) => !manifestTableNames.has(t));

  const actualMigrations = await appliedMigrationNames();
  const actualMigrationNames = new Set(actualMigrations);
  const manifestMigrationNames = new Set(manifest.migrations);
  const missingMigrations = manifest.migrations.filter((m) => !actualMigrationNames.has(m));
  const extraMigrations = actualMigrations.filter((m) => !manifestMigrationNames.has(m));

  const missingFiles = await findMissingFiles();

  const ok = tableMismatches.length === 0 && missingTables.length === 0 && missingMigrations.length === 0 && missingFiles.length === 0;

  return { ok, tableMismatches, missingTables, extraTables, missingMigrations, extraMigrations, missingFiles, elapsedMs: Date.now() - started };
};

/* istanbul ignore next -- CLI entry point, exercised by the restore drill, not by unit tests */
if (require.main === module) {
  const manifestPath = process.argv[2];
  if (!manifestPath) {
    console.error('usage: node dist/cli/verify-restore.js <manifest.json>');
    process.exit(1);
  }
  (async () => {
    try {
      const manifest = loadManifest(manifestPath);
      const result = await verifyRestore(manifest);
      const seconds = (result.elapsedMs / 1000).toFixed(1);
      if (manifest.installationId) {
        // Named before the verdict, so it is read either way: a clinic restoring onto a replacement host needs to know whose queued work this is.
        console.log(`verify-restore: this recovery point was written by installation ${manifest.installationId}`);
      }
      if (result.ok) {
        console.log(`verify-restore: OK — every table, migration and storage key matches the manifest (${seconds}s)`);
      } else {
        console.error(`verify-restore: FAILED (${seconds}s)`);
        if (result.missingTables.length) console.error('missing tables:', result.missingTables.join(', '));
        if (result.tableMismatches.length) {
          console.error('row count mismatches:', result.tableMismatches.map((m) => `${m.table} expected ${m.expected} got ${m.actual}`).join(', '));
        }
        if (result.missingMigrations.length) console.error('missing migrations:', result.missingMigrations.join(', '));
        if (result.missingFiles.length) console.error('missing storage files:', result.missingFiles.join(', '));
      }
      await prisma.$disconnect();
      process.exit(result.ok ? 0 : 1);
    } catch (err) {
      console.error('verify-restore failed:', (err as Error).message);
      await prisma.$disconnect().catch(() => undefined);
      process.exit(1);
    }
  })();
}
