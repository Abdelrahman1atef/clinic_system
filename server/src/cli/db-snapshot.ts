/** 068 (MVP v1.67 P24/P58): owner-only development snapshot; deliberately imports no application DB, Redis or service. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Prisma, PrismaClient } from '@prisma/client';
import { env } from '../config/env';
import { assertNotProduction } from '../shared/deployment';
import { canUnwrap } from '../shared/secret-box';
import { deletionOrder } from '../shared/tenant-tables';
import { TarWriter } from '../shared/tar';
import { checkRls } from './rls-check';
import { digestFile, localPath, safeKey, unpackSnapshot, type ArchiveEntry } from './db-snapshot-archive';

const BATCH = 500;
const models = Prisma.dmmf.datamodel.models;
const tableOf = (m: Prisma.DMMF.Model): string => m.dbName ?? m.name;
const allTables = models.map(tableOf);
const auditTables = ['audit_logs', 'platform_audit_logs'];
const eventTables = ['site_events', 'lead_events'];
// These catalogues are populated by migrations, even in a newly created database. No accounts/clinic data are allowed.
// T039-01 added `installation_states`: its single row is written by the migration itself, so a freshly migrated database is not empty there
// and an import has to be able to clear it like the other migration-seeded catalogues.
const catalogues = new Set(['permissions', 'plans', 'body_regions', 'specialties', 'specialty_status_changes', 'feature_flags', 'platform_settings', 'einvoice_chains', 'installation_states']);

class SnapshotError extends Error {}
function refuse(message: string): never { throw new SnapshotError(message); }
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
type Row = Record<string, string | null>;
interface Column { table: string; name: string; type: string; schema: string }
interface TableEntry { rows: number; columns: string[]; sha256: string }
export interface SnapshotManifest {
  version: 1;
  migration: string;
  skipped: string[];
  tables: Record<string, TableEntry>;
  files: Record<string, { size: number; sha256: string }>;
}
interface CommonOptions { ownerUrl?: string; uploadDir?: string; output?: (line: string) => void }
interface ExportOptions extends CommonOptions { out?: string; skipAudit?: boolean; skipEvents?: boolean; files?: boolean }
interface ImportOptions extends CommonOptions { file: string; reset?: boolean }

export const assertSnapshotEnvironment = (): void => {
  // Read the process too: a CLI must refuse even if config was loaded before APP_ENV changed.
  if ((process.env.APP_ENV ?? env.APP_ENV) === 'production') refuse('Snapshot refused: APP_ENV=production');
  assertNotProduction('db-snapshot');
};

/** Only generated-schema identifiers or catalogue type names reach here; row values always use bound SQL parameters. */
const identifier = (name: string): Prisma.Sql => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return refuse('Unsupported snapshot schema identifier');
  return Prisma.sql([`"${name}"`]);
};
const tableSql = (table: string): Prisma.Sql => {
  if (!allTables.includes(table)) return refuse('Unknown snapshot table');
  return Prisma.sql`public.${identifier(table)}`;
};
const typeSql = (c: Column): Prisma.Sql => Prisma.sql`${identifier(c.schema)}.${identifier(c.type)}`;
const ownerClient = (options: CommonOptions): PrismaClient => {
  const url = options.ownerUrl ?? env.DATABASE_MIGRATION_URL;
  if (!url) return refuse('DATABASE_MIGRATION_URL is required (database owner)');
  const parsed = new URL(url);
  // Keep SET DateStyle and timezone on the same connection as every read; no interactive transaction is needed.
  parsed.searchParams.set('connection_limit', '1');
  return new PrismaClient({ datasourceUrl: parsed.toString(), log: [] });
};

const schemaColumns = async (db: PrismaClient): Promise<Column[]> => {
  const columns = await db.$queryRaw<Column[]>`
    SELECT c.relname::text AS "table", a.attname::text AS name, t.typname::text AS type, ns.nspname::text AS schema
      FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
      JOIN pg_type t ON t.oid = a.atttypid JOIN pg_namespace ns ON ns.oid = t.typnamespace
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
     ORDER BY c.relname, a.attnum`;
  for (const model of models) {
    const actual = columns.filter((c) => c.table === tableOf(model)).map((c) => c.name).sort();
    const expected = model.fields.filter((f) => f.kind !== 'object').map((f) => f.dbName ?? f.name).sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) refuse(`Schema columns differ for ${tableOf(model)}; generate Prisma and migrate first`);
  }
  return columns.filter((c) => allTables.includes(c.table));
};

const requireOwner = async (db: PrismaClient): Promise<void> => {
  const [role] = await db.$queryRaw<{ name: string; bypass: boolean }[]>`
    SELECT current_user::text AS name, pg_has_role(current_user, 'clinic_rls_bypass', 'USAGE') AS bypass`;
  if (!role?.bypass || ['clinic_app', 'clinic_bypass', 'clinic_rls_bypass'].includes(role.name)) {
    refuse('Snapshot requires the migration owner with inherited clinic_rls_bypass USAGE; run npm run db:roles');
  }
  const owners = await db.$queryRaw<{ name: string; owner: boolean }[]>`
    SELECT c.relname::text AS name, pg_has_role(current_user, c.relowner, 'USAGE') AS owner
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`;
  if (owners.some((t) => allTables.includes(t.name) && !t.owner)) refuse('Snapshot connection must own every Prisma table');
  await db.$executeRaw`SET DateStyle TO ISO, YMD`;
  await db.$executeRaw`SET TIME ZONE 'UTC'`;
};

const latestMigration = async (db: PrismaClient): Promise<string> => {
  const rows = await db.$queryRaw<{ migration_name: string; valid: boolean }[]>`
    SELECT migration_name, (finished_at IS NOT NULL) AS valid FROM _prisma_migrations
     WHERE rolled_back_at IS NULL ORDER BY migration_name DESC`;
  if (!rows.length || rows.some((r) => !r.valid)) return refuse('Database has missing or unfinished migrations; migrate first');
  return rows[0].migration_name;
};

const rowCounts = async (db: PrismaClient): Promise<Record<string, number>> => {
  // One round trip for every table; only small metadata/count results come back.
  const queries = allTables.map((table) => Prisma.sql`SELECT ${table}::text AS name, count(*)::text AS count FROM ${tableSql(table)}`);
  const rows = await db.$queryRaw<{ name: string; count: string }[]>(Prisma.join(queries, ' UNION ALL '));
  return Object.fromEntries(rows.map((r) => [r.name, Number(r.count)]));
};

const fieldsOf = (table: string, columns: Column[]): Column[] => columns.filter((c) => c.table === table);
const primaryColumns = (model: Prisma.DMMF.Model): string[] =>
  (model.primaryKey?.fields ?? model.fields.filter((f) => f.isId).map((f) => f.name))
    .map((name) => model.fields.find((f) => f.name === name)?.dbName ?? name);

async function* rowsOf(file: string, columns: string[]): AsyncGenerator<Row> {
  const stream = fs.createReadStream(file);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      const value: unknown = JSON.parse(line);
      if (!record(value) || Object.keys(value).length !== columns.length ||
        columns.some((c) => !(c in value) || !(value[c] === null || typeof value[c] === 'string'))) {
        refuse('Snapshot row columns/types do not match the manifest');
      }
      const row: Row = {};
      for (const column of columns) {
        const cell = value[column];
        if (cell !== null && typeof cell !== 'string') return refuse('Invalid snapshot cell');
        row[column] = cell;
      }
      yield row;
    }
  } finally { lines.close(); stream.destroy(); }
}

export const exportSnapshot = async (options: ExportOptions = {}): Promise<{ file: string; manifest: SnapshotManifest }> => {
  assertSnapshotEnvironment();
  const db = ownerClient(options);
  const work = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'clinic-snapshot-export-'));
  const out = path.resolve(options.out ?? path.join(__dirname, '../../.snapshots', `snapshot-${Date.now()}.tar.gz`));
  const output = options.output ?? (() => undefined);
  let reading = false;
  try {
    await requireOwner(db);
    // A single dedicated connection, no Prisma interactive transaction or five-second timer. Import never does this.
    await db.$executeRaw`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`;
    reading = true;
    const columns = await schemaColumns(db);
    const skipped = [...(options.skipAudit ? auditTables : []), ...(options.skipEvents ? eventTables : [])];
    const manifest: SnapshotManifest = { version: 1, migration: await latestMigration(db), skipped, tables: {}, files: {} };
    for (const model of models) {
      const table = tableOf(model);
      if (skipped.includes(table)) continue;
      const fields = fieldsOf(table, columns);
      const select = fields.map((c) => c.type === 'bytea'
        ? Prisma.sql`encode(${identifier(c.name)}, 'base64') AS ${identifier(c.name)}`
        : Prisma.sql`${identifier(c.name)}::text AS ${identifier(c.name)}`);
      const file = path.join(work, `${table}.jsonl`);
      const handle = await fs.promises.open(file, 'wx', 0o600);
      let count = 0;
      try {
        for (;;) {
          const page = await db.$queryRaw<Row[]>`
            SELECT ${Prisma.join(select)} FROM ${tableSql(table)}
             ORDER BY ${Prisma.join(primaryColumns(model).map(identifier))} LIMIT ${BATCH} OFFSET ${count}`;
          if (!page.length) break;
          await handle.writeFile(page.map((row) => `${JSON.stringify(row)}\n`).join(''));
          count += page.length;
          if (table === 'documents' && options.files) {
            for (const row of page) {
              if (!row.file_path) refuse('Document has no file path');
              const key = safeKey(row.file_path);
              const source = await localPath(options.uploadDir ?? env.UPLOAD_DIR, key);
              const copy = await localPath(work, `files/${key}`);
              await fs.promises.mkdir(path.dirname(copy), { recursive: true, mode: 0o700 });
              if (!Object.hasOwn(manifest.files, key)) await fs.promises.copyFile(source, copy, fs.constants.COPYFILE_EXCL);
              manifest.files = { ...manifest.files, [key]: { size: (await fs.promises.stat(copy)).size, sha256: await digestFile(copy) } };
            }
          }
        }
      } finally { await handle.close(); }
      manifest.tables[table] = { rows: count, columns: fields.map((c) => c.name), sha256: await digestFile(file) };
      output(`${table}: ${count}`);
    }
    const after = await rowCounts(db);
    if (Object.entries(manifest.tables).some(([t, entry]) => after[t] !== entry.rows) || await latestMigration(db) !== manifest.migration) {
      refuse('Source changed during export; stop API/jobs and export again');
    }
    await db.$executeRaw`COMMIT`;
    reading = false;
    const packed = path.join(work, 'snapshot.tar.gz');
    const gzip = createGzip();
    const done = pipeline(gzip, fs.createWriteStream(packed, { mode: 0o600 }));
    void done.catch(() => undefined);
    try {
      const tar = new TarWriter(gzip);
      await tar.addBuffer('manifest.json', Buffer.from(JSON.stringify(manifest)));
      for (const name of [...Object.keys(manifest.tables).map((t) => `${t}.jsonl`), ...Object.keys(manifest.files).map((k) => `files/${k}`)]) {
        const file = await localPath(work, name);
        await tar.addStream(name, (await fs.promises.stat(file)).size, fs.createReadStream(file));
      }
      await tar.finish();
      await done;
    } catch (error) { gzip.destroy(); await done.catch(() => undefined); throw error; }
    await fs.promises.mkdir(path.dirname(out), { recursive: true });
    await fs.promises.copyFile(packed, out, fs.constants.COPYFILE_EXCL);
    return { file: out, manifest };
  } finally {
    if (reading) await db.$executeRaw`ROLLBACK`.catch(() => undefined);
    await db.$disconnect();
    await fs.promises.rm(work, { recursive: true, force: true });
  }
};

const validHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const validCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const validateArchive = async (entries: Map<string, ArchiveEntry>): Promise<SnapshotManifest> => {
  const entry = entries.get('manifest.json');
  if (!entry) return refuse('Missing snapshot manifest');
  const raw: unknown = JSON.parse(await fs.promises.readFile(entry.file, 'utf8'));
  if (!record(raw) || raw.version !== 1 || typeof raw.migration !== 'string' || !/^[a-zA-Z0-9_]+$/.test(raw.migration) ||
    !Array.isArray(raw.skipped) || raw.skipped.some((t) => typeof t !== 'string' || ![...auditTables, ...eventTables].includes(t)) ||
    !record(raw.tables) || !record(raw.files)) return refuse('Invalid snapshot manifest');
  const skipped: string[] = raw.skipped;
  if (new Set(skipped).size !== skipped.length) refuse('Duplicate skipped table');
  const tables: Record<string, TableEntry> = {};
  const files: SnapshotManifest['files'] = {};
  const wanted = new Set(['manifest.json']);
  for (const model of models) {
    const table = tableOf(model);
    if (skipped.includes(table)) continue;
    const value = raw.tables[table];
    const columns = model.fields.filter((f) => f.kind !== 'object').map((f) => f.dbName ?? f.name);
    if (!record(value) || !validCount(value.rows) || !validHash(value.sha256) || !Array.isArray(value.columns) ||
      value.columns.length !== columns.length || value.columns.some((c) => typeof c !== 'string' || !columns.includes(c)) ||
      new Set(value.columns).size !== columns.length) return refuse(`Invalid manifest table ${table}`);
    const file = entries.get(`${table}.jsonl`);
    if (!file || file.sha256 !== value.sha256) return refuse(`Snapshot checksum mismatch: ${table}`);
    let count = 0;
    for await (const row of rowsOf(file.file, columns)) {
      count++;
      if (table === 'documents' && Object.keys(raw.files).length && row.file_path && !Object.hasOwn(raw.files, row.file_path)) {
        refuse('Snapshot is missing a document object');
      }
    }
    if (count !== value.rows) return refuse(`Snapshot row count mismatch: ${table}`);
    tables[table] = { rows: value.rows, sha256: value.sha256, columns: value.columns };
    wanted.add(`${table}.jsonl`);
  }
  if (Object.keys(tables).length !== Object.keys(raw.tables).length) refuse('Unexpected snapshot table');
  for (const [key, value] of Object.entries(raw.files)) {
    safeKey(key);
    const file = entries.get(`files/${key}`);
    if (!record(value) || !validCount(value.size) || !validHash(value.sha256) || !file || file.size !== value.size || file.sha256 !== value.sha256) {
      return refuse('Snapshot document checksum mismatch');
    }
    Object.defineProperty(files, key, { value: { size: value.size, sha256: value.sha256 }, enumerable: true });
    wanted.add(`files/${key}`);
  }
  if (entries.size !== wanted.size || [...entries.keys()].some((name) => !wanted.has(name))) refuse('Unexpected snapshot archive entry');
  return { version: 1, migration: raw.migration, skipped, tables, files };
};

const sealedColumns: Record<string, string[]> = {
  identities: ['totp_secret'], users: ['totp_secret'], platform_admins: ['totp_secret'],
  tenant_channel_settings: ['credentials'], saved_payment_methods: ['token_sealed'],
  einvoice_units: ['private_key_box', 'compliance_secret_box', 'production_secret_box'],
};
const readableBox = (text: string): boolean => {
  try { return canUnwrap(JSON.parse(text)); } catch { return false; }
};
const clearUnreadable = (table: string, row: Row, factors: Set<string>, output: (line: string) => void): void => {
  const columns = sealedColumns[table] ?? [];
  if (!columns.some((c) => row[c] && row[c] !== 'null' && !readableBox(row[c]))) return;
  for (const column of columns) row[column] = null;
  if (['identities', 'users', 'platform_admins'].includes(table)) {
    row.totp_last_step = null;
    row.recovery_codes = '[]';
    row[table === 'platform_admins' ? 'factor_enrolled_at' : 'mfa_enrolled_at'] = null;
    // 035: users.totp_* is stale membership data; only identities and platform_admins govern sign-in.
    if (table !== 'users') factors.add(`${table}:${row.email}`);
  } else if (table === 'tenant_channel_settings') {
    row.status = 'not_connected'; row.credentials_hint = null; row.verified_at = null;
  } else if (table === 'saved_payment_methods') {
    row.token_sealed = ''; row.status = 'inactive';
  } else if (table === 'einvoice_units') {
    row.private_key_box = 'null'; row.status = 'revoked'; row.onboarded_at = null;
  }
  output(`Cleared unreadable sealed fields: ${table}`);
};

/** Circular optional links are patched only after every parent exists; defaults of clinic deletion remain unchanged. */
const importOrder = (checked: Record<string, string[]>): Array<{
  model: Prisma.DMMF.Model; deferred: string[]; selfRequired: string[];
}> => {
  const order = deletionOrder(models.map((m) => m.name), checked).reverse();
  return order.map((name, index) => {
    const model = models.find((m) => m.name === name);
    if (!model) return refuse('Unknown snapshot model');
    const selfRequired = model.fields.filter((f) => f.kind === 'object' && f.type === name)
      .flatMap((f) => (f.relationFromFields ?? []).filter((c) => checked[name]?.includes(c)));
    const deferred = model.fields.filter((f) => f.kind === 'object' && f.relationFromFields?.length && order.indexOf(f.type) >= index)
      .flatMap((f) => {
        if ((f.isRequired || f.relationFromFields?.some((c) => checked[name]?.includes(c))) && f.type !== name) {
          return refuse('Required snapshot relation cannot be ordered');
        }
        return (f.relationFromFields ?? []).filter((c) => !selfRequired.includes(c));
      });
    return { model, deferred: [...new Set(deferred)], selfRequired };
  });
};

const valueSql = (column: Column): Prisma.Sql => Prisma.sql`(r.value ->> ${column.name})::${typeSql(column)}`;
const transportRows = (rows: Row[], columns: Column[]): Row[] => rows.map((row) => {
  const copy = { ...row };
  for (const column of columns.filter((c) => c.type === 'bytea')) {
    const value = copy[column.name];
    if (value !== null) {
      const bytes = Buffer.from(value, 'base64');
      if (bytes.toString('base64') !== value.replace(/[\r\n]/g, '')) refuse('Invalid snapshot base64');
      copy[column.name] = `\\x${bytes.toString('hex')}`;
    }
  }
  return copy;
});

export const importSnapshot = async (options: ImportOptions): Promise<{
  counts: Record<string, number>; rlsProblems: string[]; resetFactors: string[];
}> => {
  assertSnapshotEnvironment();
  const work = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'clinic-snapshot-import-'));
  let db: PrismaClient | undefined;
  const output = options.output ?? (() => undefined);
  try {
    const entries = await unpackSnapshot(options.file, work);
    const manifest = await validateArchive(entries);
    db = ownerClient(options);
    await requireOwner(db);
    const migration = await latestMigration(db);
    if (migration !== manifest.migration) refuse(`Migration mismatch: target ${migration}; snapshot ${manifest.migration}`);
    const columns = await schemaColumns(db);
    const countsBefore = await rowCounts(db);
    // T039-01: a recovered installation is read-only until `recovery-activate` records who unfroze it and why. An import must not be a way to
    // un-freeze it - it records nothing - and it must not carry another installation's recovery state in over the top. Checked before anything
    // else, so it also wins over the "not empty" refusal below: a recovered target with data in it is recovered first.
    const targetState = await db.$queryRaw<{ mode: string }[]>`
      SELECT "mode"::text AS mode FROM public."installation_states" WHERE "id" = 'installation'`;
    if (targetState[0]?.mode === 'recovered') {
      refuse('Snapshot target is a recovered installation (read-only until activated); run recovery-activate on it, then import');
    }
    const nonempty = allTables.filter((t) => countsBefore[t] > 0 && !catalogues.has(t));
    if (nonempty.length && !options.reset) refuse(`Snapshot target is not empty (${nonempty.join(', ')}); use a fresh migrated database or --reset`);
    if (options.reset) {
      // #232: both trails carry a statement-level BEFORE TRUNCATE guard now, and the message names the ones that are on rather than only the clinic
      // trail - a guard that says "audit" while the operator trail is the one in the way teaches the operator the wrong thing.
      const guards = await db.$queryRaw<{ table: string }[]>`
        SELECT c.relname::text AS "table" FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE t.tgrelid IN (to_regclass('public.audit_logs'), to_regclass('public.platform_audit_logs'))
           AND NOT t.tgisinternal AND (t.tgtype::int & 32) = 32 AND t.tgenabled <> 'D'`;
      if (guards.length) {
        const trails = [...new Set(guards.map((guard) => guard.table))].sort().join(', ');
        refuse(`Immutable audit TRUNCATE guard blocks --reset (${trails}); use a fresh migrated database (triggers stay enabled)`);
      }
    }
    // Validate destination objects before the first data mutation; existing objects must be identical.
    for (const [key, info] of Object.entries(manifest.files)) {
      const destination = await localPath(options.uploadDir ?? env.UPLOAD_DIR, key);
      if (fs.existsSync(destination) && await digestFile(destination) !== info.sha256) refuse('Destination document already exists with different bytes');
    }
    // CHECK-dependent nullable links (approved returns, merged leads) cannot be emptied while inserting.
    const checks = await db.$queryRaw<{ table: string; column: string }[]>`
      SELECT cl.relname::text AS "table", a.attname::text AS "column" FROM pg_constraint co
      JOIN pg_class cl ON cl.oid = co.conrelid
      JOIN pg_attribute a ON a.attrelid = cl.oid AND a.attnum = ANY(co.conkey)
      WHERE co.contype = 'c' AND cl.relnamespace = 'public'::regnamespace`;
    const checked = Object.fromEntries(models.map((m) => [m.name, checks.filter((c) => c.table === tableOf(m)).map((c) => c.column)]));
    // The CareEpisode link trigger compares both parents during INSERT. Restore
    // the encounter's appointment first, even though its FK is nullable.
    checked.Encounter.push('appointment_id');
    const order = importOrder(checked);
    // Avoid the live ticket trigger for pre-041 arrivals whose source ticket is NULL. Restore just the ticket column
    // immediately after INSERT; UPDATE OF check_in_time never fires, and no counter is allocated or changed.
    const usedTickets = new Set<string>();
    const appointments = entries.get('appointments.jsonl');
    if (appointments) for await (const row of rowsOf(appointments.file, manifest.tables.appointments.columns)) {
      if (row.ticket_number !== null) usedTickets.add(row.ticket_number);
    }
    let nextTicket = -2147483648;
    const temporaryTicket = (): string => {
      while (usedTickets.has(String(nextTicket)) && nextTicket <= 2147483647) nextTicket++;
      if (nextTicket > 2147483647) return refuse('No unused temporary ticket available for legacy arrivals');
      return String(nextTicket++);
    };
    // Empty migration-seeded catalogues as a unit, in dependency order. Refuse application data above.
    if (options.reset) {
      await db.$executeRaw(Prisma.sql`TRUNCATE TABLE ${Prisma.join([...order].reverse().map(({ model }) => tableSql(tableOf(model))))} RESTART IDENTITY`);
    } else {
      for (const { model } of [...order].reverse()) {
        const table = tableOf(model);
        if (countsBefore[table] && catalogues.has(table)) await db.$executeRaw(Prisma.sql`DELETE FROM ${tableSql(table)}`);
      }
    }
    const factors = new Set<string>();
    for (const { model, deferred, selfRequired } of order) {
      const table = tableOf(model);
      const entry = entries.get(`${table}.jsonl`);
      if (!entry) continue;
      const fields = fieldsOf(table, columns);
      let batch: Row[] = [];
      let inserted = 0;
      const insert = async () => {
        if (!batch.length || !db) return;
        if (selfRequired.length) {
          const keys = primaryColumns(model);
          if (keys.length !== 1) refuse('Unsupported composite self-reference in snapshot');
          const key = keys[0];
          const needed = batch.flatMap((r) => [r[key], ...selfRequired.map((c) => r[c])]).filter((v) => v !== null);
          const present = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
            SELECT ${identifier(key)}::text AS id FROM ${tableSql(table)}
            WHERE ${identifier(key)}::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(needed)}::jsonb))`);
          const existing = new Set(present.map((r) => r.id));
          const ready = new Map(batch.filter((r) => !existing.has(r[key] ?? '')).map((r) => [r[key], r]));
          // A self-reference can use a parent in this same multi-row INSERT, or one inserted in an earlier pass.
          let changed: boolean;
          do {
            changed = false;
            for (const [id, row] of ready) if (selfRequired.some((c) => row[c] !== null && !existing.has(row[c]) && !ready.has(row[c]))) {
              ready.delete(id); changed = true;
            }
          } while (changed);
          batch = [...ready.values()];
          if (!batch.length) return;
        }
        const legacy: string[] = [];
        if (table === 'appointments') for (const row of batch) {
          if (row.check_in_time !== null && row.ticket_number === null) {
            row.ticket_number = temporaryTicket();
            if (row.id) legacy.push(row.id);
          }
        }
        const transformed = transportRows(batch, fields);
        await db.$executeRaw(Prisma.sql`
          INSERT INTO ${tableSql(table)} (${Prisma.join(fields.map((c) => identifier(c.name)))})
          SELECT ${Prisma.join(fields.map(valueSql))} FROM jsonb_array_elements(${JSON.stringify(transformed)}::jsonb) AS r(value)`);
        if (legacy.length) await db.$executeRaw`
          UPDATE appointments SET ticket_number = NULL
           WHERE id::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(legacy)}::jsonb))`;
        inserted += batch.length;
        batch = [];
      };
      do {
        const before = inserted;
        for await (const row of rowsOf(entry.file, fields.map((c) => c.name))) {
          clearUnreadable(table, row, factors, output);
          for (const column of deferred) row[column] = null;
          batch.push(row);
          if (batch.length === BATCH) await insert();
        }
        await insert();
        if (selfRequired.length && inserted === before && inserted < manifest.tables[table].rows) {
          refuse(`Cannot order CHECK-dependent self-references for ${table}; use a fresh target after this partial import`);
        }
      } while (selfRequired.length && inserted < manifest.tables[table].rows);
      output(`${table}: ${manifest.tables[table].rows}`);
    }
    for (const { model, deferred } of order.filter((item) => item.deferred.length)) {
      const table = tableOf(model);
      const entry = entries.get(`${table}.jsonl`);
      if (!entry) continue;
      const fields = fieldsOf(table, columns);
      const keys = primaryColumns(model);
      const links = fields.filter((c) => deferred.includes(c.name));
      let batch: Row[] = [];
      const update = async () => {
        if (!batch.length || !db) return;
        await db.$executeRaw(Prisma.sql`
          UPDATE ${tableSql(table)} AS dest SET ${Prisma.join(links.map((c) => Prisma.sql`${identifier(c.name)} = ${valueSql(c)}`))}
          FROM jsonb_array_elements(${JSON.stringify(batch)}::jsonb) AS r(value)
          WHERE ${Prisma.join(fields.filter((c) => keys.includes(c.name)).map((c) => Prisma.sql`dest.${identifier(c.name)} = ${valueSql(c)}`), ' AND ')}`);
        batch = [];
      };
      for await (const row of rowsOf(entry.file, fields.map((c) => c.name))) {
        if (deferred.some((c) => row[c] !== null)) batch.push(Object.fromEntries([...keys, ...deferred].map((c) => [c, row[c]])));
        if (batch.length === BATCH) await update();
      }
      await update();
    }
    for (const key of Object.keys(manifest.files)) {
      const destination = await localPath(options.uploadDir ?? env.UPLOAD_DIR, key);
      if (!fs.existsSync(destination)) {
        await fs.promises.mkdir(path.dirname(destination), { recursive: true });
        await fs.promises.copyFile(path.join(work, 'files', key), destination, fs.constants.COPYFILE_EXCL);
      }
    }
    const counts = await rowCounts(db);
    const mismatches = allTables.filter((t) => counts[t] !== (manifest.tables[t]?.rows ?? 0));
    if (mismatches.length) refuse(`Imported row counts differ from manifest: ${mismatches.join(', ')}`);
    const rlsProblems = await checkRls(db, 'clinic_app', output);
    output(`RLS check: ${rlsProblems.length ? 'FAILED' : 'OK'}`);
    for (const account of factors) output(`Set up second factor again: ${account}`);
    // T039-01: this table decides whether the installation accepts writes, and the import has just replaced it with the snapshot's row.
    // Said out loud, the way a cleared sealed field is: a silent change of recovery state is the one transition this feature exists to make
    // deliberate.
    const importedState = await db.$queryRaw<{ mode: string; armed_at: Date | null; activated_by: string | null }[]>`
      SELECT "mode"::text AS mode, "armed_at", "activated_by" FROM public."installation_states" WHERE "id" = 'installation'`;
    const state = importedState[0];
    if (state) {
      output(
        `Recovery state now comes from the snapshot: mode=${state.mode}` +
          (state.armed_at ? `, armed_at=${state.armed_at.toISOString()}` : '') +
          (state.activated_by ? `, activated_by=${state.activated_by}` : ''),
      );
    }
    output('restart the API to clear caches');
    if (rlsProblems.length) refuse('Import completed but RLS check failed; correct roles/policies before starting the API');
    return { counts, rlsProblems, resetFactors: [...factors] };
  } finally { await db?.$disconnect(); await fs.promises.rm(work, { recursive: true, force: true }); }
};

export const main = async (args = process.argv.slice(2)): Promise<void> => {
  assertSnapshotEnvironment();
  const [command, ...flags] = args;
  const values: Record<string, string> = {};
  const switches = new Set<string>();
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (['--out', '--file'].includes(flag)) {
      const value = flags[++i];
      if (!value || value.startsWith('--') || flag in values) refuse('Missing or duplicate snapshot file option');
      values[flag] = value;
    } else if (['--skip-audit', '--skip-events', '--files', '--reset'].includes(flag) && !switches.has(flag)) switches.add(flag);
    else refuse('Unknown or duplicate snapshot option');
  }
  if (command === 'export' && !values['--file'] && !switches.has('--reset')) {
    const result = await exportSnapshot({ out: values['--out'], skipAudit: switches.has('--skip-audit'), skipEvents: switches.has('--skip-events'), files: switches.has('--files'), output: console.log });
    console.log(`Snapshot written: ${result.file}`);
  } else if (command === 'import' && values['--file'] && !values['--out'] && [...switches].every((s) => s === '--reset')) {
    await importSnapshot({ file: values['--file'], reset: switches.has('--reset'), output: console.log });
  } else refuse('Usage: db-snapshot export [--out file] [--skip-audit] [--skip-events] [--files] | import --file file [--reset]');
};

if (require.main === module) {
  void main().catch((error: unknown) => {
    // Database errors may contain a failing row (including hashes/boxes); never print them or their query parameters.
    console.error(error instanceof SnapshotError ? error.message : 'Snapshot failed: database, archive or file operation failed; no row contents are printed. Use a fresh migrated target after a partial import.');
    process.exitCode = 1;
  });
}
