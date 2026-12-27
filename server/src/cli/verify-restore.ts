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
import type { KeyFileState, RecoveryIdentityVerdict } from '../shared/installation-identity/installation-identity.rules';
import { read as readIdentity } from '../shared/installation-identity/installation-identity.repository';
import { recoveryIdentityVerdict } from '../shared/installation-identity/installation-identity.rules';
import { isImageKey } from '../shared/images';

export interface RestoreManifest {
  tables: Record<string, number>;
  migrations: string[];
  /** 079 (WP-02 T016-02): the installation the recovery point came from, when the manifest records one. */
  installationId?: string | null;
  /** T031-04 (079 WP-04): the identity the recovery point was written under - the value a licence and a registration are bound to. */
  installationIdentifier?: string | null;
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
  const application = (JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
    application?: { installation_id?: string | null; installation_identifier?: string | null };
  }).application;
  return {
    tables: raw.tables,
    migrations: raw.migrations,
    installationId: application?.installation_id ?? null,
    installationIdentifier: application?.installation_identifier ?? null,
  };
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

/**
 * T031-04 (079 WP-04 §1.4): what the run says about whose recovery point this is, and whether that sentence alone stops it.
 *
 * It does not. The exit code answers one question - is this copy intact - and a machine that holds the identity and lost its key has an intact copy.
 * `restore.sh` turns a non-zero exit into "the restore failed", so failing here told an operator on their worst day that a good restore was bad, at the
 * last step, with the data fine. The line is printed before the verdict so it is read either way, and the operator acts on it: restore the key file
 * before verifying a licence. The same holds for `different`, which is a replacement host and a transfer decision (T132) rather than a
 * failed copy. This function is the decision in one place so a test can hold it: a verdict that sets `failsRun` is a verdict that reports a copy as bad.
 */
export const identityReport = (
  verdict: RecoveryIdentityVerdict,
  ids: { manifest: string | null; local: string | null }
): { line: string; failsRun: boolean } => {
  const lines: Record<RecoveryIdentityVerdict, string> = {
    match: `this machine is installation ${ids.local} and holds its key`,
    different: `this recovery point was written by installation ${ids.manifest} and this machine is ${ids.local} - a replacement host, which is a transfer decision (T132) before it is a restore`,
    'no-key': `the key file given for installation ${ids.local} is not there - this machine can serve reads and cannot prove itself; restore the key file before verifying a licence`,
    'not-checked': 'no installation key file was given, so this run compared the copy and did not check whose it is',
    'no-identity': 'neither this recovery point nor this machine carries an installation identity, so there is nothing to compare',
  };
  // Only `no-key` fails the run, and it now means one thing: a key file was offered and it is not there, which is a caller error worth stopping for.
  // `not-checked` is the counts-only run the usage line allows, and `different` is a transfer decision for the operator, not a bad copy.
  return { line: lines[verdict], failsRun: verdict === 'no-key' };
};

/**
 * T031-05 (079 WP-04): the key file's state, read from the path the operator gave - the first link in the chain that ends in the exit code.
 *
 * Exported so the case calls the CLI's own reading instead of a copy of it. A test that re-typed this expression would agree with itself and keep
 * passing while the CLI changed: a `statSync().isFile()`, a trim, a default path. The three states stay apart here and stay apart all the way down.
 */
export const keyFileStateOf = (keyFile: string | undefined): KeyFileState =>
  !keyFile ? 'not-offered' : fs.existsSync(keyFile) ? 'present' : 'missing';

/* istanbul ignore next -- CLI entry point, exercised by the restore drill, not by unit tests */
if (require.main === module) {
  const manifestPath = process.argv[2];
  const keyFile = process.argv[3];
  if (!manifestPath) {
    console.error('usage: node dist/cli/verify-restore.js <manifest.json> [path-to-private-key-file]');
    process.exit(1);
  }
  // T031-04: the key file is optional, because a run that only compares counts does not need it. The three states are kept apart all the way to the
  // verdict: no path offered (`not-checked`), a path that is not there (`no-key`, a caller error), and a key in hand (`match` or `different`).
  const keyFileState = keyFileStateOf(keyFile);
  (async () => {
    try {
      const manifest = loadManifest(manifestPath);
      const result = await verifyRestore(manifest);
      const seconds = (result.elapsedMs / 1000).toFixed(1);
      if (manifest.installationId) {
        // Named before the verdict, so it is read either way: a clinic restoring onto a replacement host needs to know whose queued work this is.
        console.log(`verify-restore: this recovery point was written by installation ${manifest.installationId}`);
      }
      // T031-04 (079 WP-04): whose archive this is, and whether this machine can prove it is that installation. The key file is the second argument
      // because its path is the installer's decision, not a default (`installation-mint` takes it the same way). The verdict is reported, never folded
      // into the exit code: see `identityReport`.
      const local = await readIdentity();
      const verdict = recoveryIdentityVerdict({
        manifestIdentifier: manifest.installationIdentifier ?? null,
        localIdentifier: local?.identifier ?? null,
        keyFile: keyFileState,
      });
      const identity = identityReport(verdict, { manifest: manifest.installationIdentifier ?? null, local: local?.identifier ?? null });
      // The path itself, when one was given and is not there: the verdict says what that means, and this says which file to look for.
      if (keyFileState === 'missing') console.error(`verify-restore: the identity key file ${keyFile} does not exist`);
      console.log(`verify-restore: ${identity.line}`);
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
      process.exit(result.ok && !identity.failsRun ? 0 : 1);
    } catch (err) {
      console.error('verify-restore failed:', (err as Error).message);
      await prisma.$disconnect().catch(() => undefined);
      process.exit(1);
    }
  })();
}
