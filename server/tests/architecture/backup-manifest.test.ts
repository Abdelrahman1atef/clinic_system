import { execFileSync, spawnSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * WP-05 T036-01: the recovery-point manifest.
 *
 * The script is run for real against a throwaway tree, because the things that can go wrong here are all about what the
 * filesystem and the environment actually produce: a missing hash, a document count that says zero when the directory
 * could not be read, or a secret that reaches a file which is then encrypted and shipped off the machine.
 */

const SCRIPT = path.resolve(__dirname, '../../../deploy/backup/manifest.mjs');
const BACKUP_SH = path.resolve(__dirname, '../../../deploy/backup/backup.sh');

const tree = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-'));
  const uploads = path.join(root, 'uploads');
  fs.mkdirSync(path.join(uploads, 'patients', '2026'), { recursive: true });
  fs.writeFileSync(path.join(uploads, 'one.txt'), 'a');
  fs.writeFileSync(path.join(uploads, 'patients', '2026', 'two.bin'), 'bb');
  const db = path.join(root, 'db.json');
  fs.writeFileSync(
    db,
    JSON.stringify({
      tables: { Patient: 2, Encounter: 1 },
      migrations: ['001_init', '002_add'],
      pending_external_operations: { messages_queued: 1, accounting_source_events_pending: 0 },
    }),
  );
  return { root, uploads, db, out: path.join(root, 'manifest.json') };
};

const env = (overrides: Record<string, string> = {}) => ({
  PATH: process.env.PATH ?? '',
  DEPLOYMENT_PROFILE: 'local',
  STORAGE_DRIVER: 'local',
  APP_VERSION: '1.2.3',
  // 079 (WP-02 T016-02): a local installation must name itself, and this env is the one the backup container runs with.
  INSTALLATION_ID: 'clinic-test',
  GIT_SHA: 'abc123',
  BACKUP_AGE_RECIPIENT: 'age1testrecipient',
  BACKUP_HEARTBEAT_FILE: '/var/lib/clinic/backup/last-success',
  PLATFORM_MASTER_KEY_FILE: '/etc/clinic/platform-master.key',
  // A secret the manifest must never carry, even though the backup process holds it.
  JWT_SECRET: 'this-must-not-be-in-the-manifest',
  DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:this-must-not-either@db/clinic',
  ...overrides,
});

const run = (paths: { db: string; uploads: string; out: string }, overrides: Record<string, string> = {}) =>
  spawnSync('node', [SCRIPT, paths.db, paths.uploads, paths.out], { env: env(overrides), encoding: 'utf8' });

describe('the recovery-point manifest', () => {
  it('names every document with its size and hash, and totals them', () => {
    const paths = tree();
    const result = run(paths);
    expect(result.status).toBe(0);
    const manifest = JSON.parse(fs.readFileSync(paths.out, 'utf8'));

    const sha = (text: string) => createHash('sha256').update(text).digest('hex');
    expect(manifest.documents.files).toEqual([
      { path: 'one.txt', size: 1, sha256: sha('a') },
      { path: 'patients/2026/two.bin', size: 2, sha256: sha('bb') },
    ]);
    expect(manifest.documents.count).toBe(2);
    expect(manifest.documents.total_bytes).toBe(3);
    expect(manifest.documents.error).toBeNull();
  });

  it('records the installation id the backup was written under', () => {
    // The one fact a replacement host cannot otherwise recover: the manifest is what an operator reads to know which installation's queued work is
    // in the dump, and therefore which namespace the drain has to move from.
    const paths = tree();
    expect(run(paths, { INSTALLATION_ID: 'clinic-4f2a9c1e' }).status).toBe(0);
    expect(JSON.parse(fs.readFileSync(paths.out, 'utf8')).application.installation_id).toBe('clinic-4f2a9c1e');
  });

  it('carries the database half through untouched, including what was still pending', () => {
    const paths = tree();
    expect(run(paths).status).toBe(0);
    const manifest = JSON.parse(fs.readFileSync(paths.out, 'utf8'));
    expect(manifest.database.tables).toEqual({ Patient: 2, Encounter: 1 });
    expect(manifest.database.migrations).toEqual(['001_init', '002_add']);
    expect(manifest.database.pending_external_operations).toEqual({
      messages_queued: 1,
      accounting_source_events_pending: 0,
    });
  });

  it('names the application, the configuration and the key material by reference only', () => {
    const paths = tree();
    expect(run(paths).status).toBe(0);
    const manifest = JSON.parse(fs.readFileSync(paths.out, 'utf8'));
    // 079 (WP-02 T016-02): the installation the recovery point came from is part of the application half, because a restore brings the database
    // and not the `.env` - this is the only place that says which installation's queued work is inside the dump.
    // T031-04 (079 WP-04): the identity the archive was written under travels beside the queue namespace, and both are named here so a third field
    // added to `application` has to be a decision rather than an omission.
    expect(manifest.application).toEqual({ version: '1.2.3', git_sha: 'abc123', profile: 'local', installation_id: 'clinic-test', installation_identifier: null });
    expect(manifest.configuration).toMatchObject({ DEPLOYMENT_PROFILE: 'local', STORAGE_DRIVER: 'local' });
    expect(manifest.keys).toEqual({
      age_recipient: 'age1testrecipient',
      platform_master_key_file: '/etc/clinic/platform-master.key',
      heartbeat: 'file',
    });
    expect(manifest.secrets_recorded).toBe(false);
  });

  it('never carries a secret, even though the backup process holds several', () => {
    const paths = tree();
    expect(run(paths).status).toBe(0);
    const text = fs.readFileSync(paths.out, 'utf8');
    expect(text).not.toContain('this-must-not-be-in-the-manifest');
    expect(text).not.toContain('this-must-not-either');
    // The list of settings is a list, so a new variable cannot join the manifest by being set.
    expect(Object.keys(JSON.parse(text).configuration)).not.toContain('JWT_SECRET');
    expect(Object.keys(JSON.parse(text).configuration)).not.toContain('DATABASE_BYPASS_URL');
  });

  it('fails rather than reporting zero documents when the documents root cannot be read', () => {
    const paths = tree();
    const missing = path.join(paths.root, 'not-there');
    const result = run({ ...paths, uploads: missing });
    // Exit 3 is "the file half could not be read": the caller must not upload a database-only manifest as a success.
    expect(result.status).toBe(3);
    const manifest = JSON.parse(fs.readFileSync(paths.out, 'utf8'));
    expect(manifest.documents.count).toBe(0);
    expect(manifest.documents.error).toBe('ENOENT');
  });

  it('is built before the manifest is encrypted, and a failure stops the run', () => {
    const lines = fs.readFileSync(BACKUP_SH, 'utf8').split('\n');
    // 079 (WP-06): the script names the file rather than assuming the image's `/manifest.mjs`, because the native installation runs it from a
    // versioned directory on a clinic's machine. The default is still the image's path, and the order this test is about is unchanged.
    expect(lines.some((line) => line.includes('MANIFEST_JS="${MANIFEST_JS:-/manifest.mjs}"'))).toBe(true);
    const build = lines.findIndex((line) => line.includes('node "$MANIFEST_JS"'));
    const encrypt = lines.findIndex((line) => line.includes('encrypt-manifest'));
    expect(build).toBeGreaterThan(-1);
    expect(encrypt).toBeGreaterThan(build);
    expect(lines[build]).toContain('|| fail "manifest-extended"');
    // The database half is written to its own file, so the extended manifest is the only one that gets uploaded.
    expect(lines.some((line) => line.includes('-o "$WORK/db-manifest.json"'))).toBe(true);
  });

  it('is accepted by the program that reads it, run for real', () => {
    // The defect this closes: the writer moved `tables` and `migrations` inside `database`, and the reader in
    // `server/src/cli/verify-restore.ts` refused the file - on master only, because the rehearsal is gated to master and
    // the nightly. A backup whose restore check reports failure is worse than no check at all.
    const paths = tree();
    expect(run(paths).status).toBe(0);
    const probe = path.join(paths.root, 'load-manifest.ts');
    fs.writeFileSync(
      probe,
      [
        `import { loadManifest } from ${JSON.stringify(path.resolve(__dirname, '../../src/cli/verify-restore'))};`,
        'const manifest = loadManifest(process.argv[2]);',
        'console.log(JSON.stringify({ tables: Object.keys(manifest.tables).length, migrations: manifest.migrations.length }));',
      ].join('\n'),
    );
    const result = spawnSync(process.execPath, [require.resolve('tsx/cli'), probe, paths.out], {
      cwd: path.resolve(__dirname, '../../..'),
      env: { ...env(), DATABASE_URL: 'postgresql://clinic_app:pw@127.0.0.1:5432/clinic_test' },
      encoding: 'utf8',
    });
    expect(result.stderr).not.toContain('is not a valid manifest');
    expect(result.status).toBe(0);
    expect(JSON.parse((result.stdout || '{}').trim().split('\n').pop() ?? '{}')).toEqual({ tables: 2, migrations: 2 });
  });

  it('is copied into the backup image, because backup.sh runs it from /', () => {
    const dockerfile = fs.readFileSync(path.resolve(__dirname, '../../../deploy/backup/Dockerfile'), 'utf8');
    expect(dockerfile).toContain('COPY deploy/backup/manifest.mjs /manifest.mjs');
  });
});

/**
 * 2026-12-17: the manifest query shipped in #186 naming `"Message"`, the Prisma model, where the database has `messages`,
 * the table the migration creates. Nothing caught it: the manifest unit tests exercise `manifest.mjs`, and the query
 * itself only runs inside a real backup. The rehearsal on master found it the expensive way (`ERROR: relation "Message"
 * does not exist`, `backup_failed reason:"manifest"`, no dump, and every later step failing behind it).
 *
 * The first version of this guard read the one heredoc in `backup.sh` and stopped there, while the same two scripts hand
 * psql five more queries through `-c`: the RLS bypass check, `current_user`, the relation count, and two in
 * `restore.sh`. A query added outside the heredoc passed it. It now reads every SQL string in both scripts, and asserts
 * that it found them, so a broken extraction cannot pass as a clean one.
 */
describe('the queries in the backup path read tables that exist', () => {
  const RESTORE_SH = path.resolve(__dirname, '../../../deploy/backup/restore.sh');
  const SCRIPTS = [BACKUP_SH, RESTORE_SH];

  /**
   * Every SQL string a script hands to psql: heredoc bodies, and `-c`/`--command` arguments read to their closing quote.
   * The argument is scanned rather than matched by a regex because a shell string carries escaped quotes of its own
   * (`-c "SELECT ... FROM \"Message\" ..."`), and a lazy `.*?` stops at the first one and loses the table name.
   */
  const queries = (file: string): string[] => {
    const text = fs.readFileSync(file, 'utf8');
    const found: string[] = [];
    for (const match of text.matchAll(/<<-?'?([A-Za-z_]+)'?[^\n]*\n([\s\S]*?)\n\1[ \t]*(?:\n|$)/g)) found.push(match[2]);
    const start = /(?:-c|--command)\s+(['"])/g;
    let opener: RegExpExecArray | null;
    while ((opener = start.exec(text))) {
      const quote = opener[1];
      let i = start.lastIndex;
      let value = '';
      while (i < text.length) {
        const ch = text[i];
        if (ch === '\\' && text[i + 1] === quote) {
          value += quote;
          i += 2;
          continue;
        }
        if (ch === quote) break;
        value += ch;
        i += 1;
      }
      found.push(value);
      start.lastIndex = i + 1;
    }
    // A query that arrives as a variable - `-c "$BYPASS_SQL"`, `-c "$RECORD_SQL"` - is still a query the script runs, and reading only the variable's
    // name would pass this guard while seeing none of the SQL in it. The value is read from the assignment, so the tables inside it are still checked.
    for (const value of [...found]) {
      const reference = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(value.trim());
      if (!reference) continue;
      const name = reference[1];
      const assignment = text.search(new RegExp('(^|\\n)' + name + '="'));
      if (assignment < 0) continue;
      const open = text.indexOf('"', assignment);
      let i = open + 1;
      let body = '';
      while (i < text.length) {
        const ch = text[i];
        if (ch === '\\' && text[i + 1] === '"') {
          body += '"';
          i += 2;
          continue;
        }
        if (ch === '"') break;
        body += ch;
        i += 1;
      }
      found.push(body);
    }
    return found;
  };

  /** Every table the migrations create, spelled as the database spells it. */
  const created = (): Set<string> => {
    const dir = path.resolve(__dirname, '../../prisma/migrations');
    const names = new Set<string>();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(dir, entry.name, 'migration.sql');
      if (!fs.existsSync(file)) continue;
      for (const match of fs.readFileSync(file, 'utf8').matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?([A-Za-z_][\w.]*)"?/g)) {
        names.add(match[1]);
      }
    }
    return names;
  };

  it('finds the queries it is meant to read, so an extraction that stopped working cannot pass', () => {
    const backup = queries(BACKUP_SH).join('\n');
    const restore = queries(RESTORE_SH).join('\n');
    // The RLS bypass check and the manifest in backup.sh; `current_user` and the relation count in restore.sh.
    expect(backup).toContain('pg_roles');
    expect(backup).toContain('messages_queued');
    expect(restore).toContain('current_user');
    expect(restore).toContain('pg_class');
  });

  it('names only tables the migrations create, so a model name cannot stand in for a table name', () => {
    const known = created();
    // Prisma's own bookkeeping, the catalogs, and the `pg_*` functions' tables are not ours to create.
    const ignored = (name: string) =>
      name === '_prisma_migrations' || name.startsWith('information_schema') || name.startsWith('pg_');
    const referenced = new Set<string>();
    for (const file of SCRIPTS) {
      for (const query of queries(file)) {
        for (const match of query.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+"?([A-Za-z_][\w.]*)"?/g)) referenced.add(match[1]);
      }
    }
    const missing = [...referenced].filter((name) => !ignored(name) && !known.has(name));
    expect(missing).toEqual([]);
  });
});
