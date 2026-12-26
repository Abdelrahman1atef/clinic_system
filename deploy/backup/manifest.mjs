#!/usr/bin/env node
/**
 * WP-05 T036-01: the recovery-point manifest.
 *
 * `verify-restore` and a human restoring a clinic both need to know what the backup *contains*, not only how many rows a
 * table had. This script takes the database half of the manifest (written by `backup.sh` inside the same repeatable-read
 * snapshot as the dump), adds the parts that are not in the database, and writes one JSON document:
 *
 *   application   - the version and revision the recovery point belongs to
 *   database      - row counts, applied migrations, and the external work that was still pending
 *   documents     - every file under the uploads root with its size and SHA-256, so a restore can prove nothing is missing
 *   configuration - the settings a restore must reproduce, and **no secret**: references only
 *   keys          - which key material the archive needs, by identity and path, never the material itself
 *
 * Usage: manifest.mjs <db-manifest.json> <uploads-dir> <out.json>
 * Every value comes from the environment the backup already runs with; nothing here reads a secret.
 */
import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const [dbManifestPath, uploadsDir, outPath] = process.argv.slice(2);
if (!dbManifestPath || !uploadsDir || !outPath) {
  console.error('usage: manifest.mjs <db-manifest.json> <uploads-dir> <out.json>');
  process.exit(2);
}

const env = process.env;

/** The settings a restore has to reproduce. Deliberately a list, so a new secret cannot join by accident. */
const CONFIGURATION_KEYS = [
  'DEPLOYMENT_PROFILE',
  'APP_ENV',
  'STORAGE_DRIVER',
  'UPLOAD_DIR',
  'EDGE_MODE',
  'EINVOICE_PROVIDER',
  'PAYMENT_GATEWAY',
  'WHATSAPP_PROVIDER',
  'SMS_PROVIDER',
  'EMAIL_PROVIDER',
];

const sha256 = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });

/** Every regular file under `root`, relative to it, with a separator that reads the same on every host. */
const walk = (root) => {
  const out = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  visit(root);
  return out;
};

const main = async () => {
  const database = JSON.parse(readFileSync(dbManifestPath, 'utf8'));

  const files = [];
  let totalBytes = 0;
  let documentsError = null;
  try {
    for (const full of walk(uploadsDir)) {
      const size = statSync(full).size;
      totalBytes += size;
      files.push({ path: relative(uploadsDir, full).split(sep).join('/'), size, sha256: await sha256(full) });
    }
  } catch (error) {
    // A manifest that silently records zero documents when the directory is unreadable is worse than one that says so:
    // the restore check would then pass against a backup that never had the files.
    documentsError = error?.code ?? String(error);
  }

  const configuration = {};
  for (const key of CONFIGURATION_KEYS) if (env[key] !== undefined) configuration[key] = env[key];

  const manifest = {
    schema: 2,
    created_at: new Date().toISOString(),
    application: {
      version: env.APP_VERSION ?? null,
      git_sha: env.GIT_SHA ?? null,
      profile: env.DEPLOYMENT_PROFILE ?? 'hosted',
      // 079 (WP-02 T016-02): which installation this recovery point came from. A restore brings the database and not the `.env`, so this is the
      // only place that can say whether the id on the machine matches the one the queued work in the dump was written under.
      installation_id: env.INSTALLATION_ID || env.NODE_ENV || null,
      // T031-04 (079 WP-04): the installation's identity - the value a licence and a registration are bound to, read from the row the mint wrote and
      // passed in by `backup.sh`. `installation_id` above is the queue namespace and answers a different question; an archive written by an
      // installation that never minted carries `null` here, which `verify-restore` reports rather than guessing at.
      installation_identifier: env.INSTALLATION_IDENTIFIER || null,
    },
    // T092: which run produced this archive, and what it covers. Written by the run itself from the scope it decided before this file was built, so the
    // manifest cannot disagree with the row and the service state about coverage. An archive whose scope nobody recorded says `unknown`.
    attempt_id: env.RECOVERY_ATTEMPT_ID || null,
    scope: env.RECOVERY_SCOPE === 'database_only' || env.RECOVERY_SCOPE === 'database_and_documents' ? env.RECOVERY_SCOPE : 'unknown',
    // `database` is where the database half lives, and it is also spread at the top level. That is deliberate: the
    // program that reads a manifest is `verify-restore`, it ships inside the backup image, and an image older than the
    // archive it restores must still accept it. One object is spread twice, so the two views cannot disagree - and
    // `backup-manifest.test.ts` runs the CLI's own `loadManifest` against this output so the writer cannot drift from
    // its reader again.
    ...database,
    database,
    documents: {
      root: uploadsDir,
      storage_driver: env.STORAGE_DRIVER ?? 'local',
      count: files.length,
      total_bytes: totalBytes,
      error: documentsError,
      files,
    },
    configuration,
    keys: {
      // Identity and location only: the archive needs the matching private key, and this file never carries one.
      age_recipient: env.BACKUP_AGE_RECIPIENT ?? null,
      platform_master_key_file: env.PLATFORM_MASTER_KEY_FILE ?? null,
      heartbeat: env.BACKUP_HEARTBEAT_URL ? 'url' : env.BACKUP_HEARTBEAT_FILE ? 'file' : null,
    },
    secrets_recorded: false,
  };

  writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const summary = {
    event: 'backup_manifest',
    tables: Object.keys(database.tables ?? {}).length,
    migrations: (database.migrations ?? []).length,
    documents: files.length,
    document_bytes: totalBytes,
    scope: manifest.scope,
    attempt_id: manifest.attempt_id,
    documents_error: documentsError,
  };
  console.log(JSON.stringify(summary));
  // The documents error is the caller's to fail on: a backup whose file half could not be read is not a recovery point.
  if (documentsError) process.exit(3);
};

main().catch((error) => {
  console.error(JSON.stringify({ event: 'backup_manifest_failed', reason: error?.message ?? String(error) }));
  process.exit(1);
});
