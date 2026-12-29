import { execFileSync } from 'child_process';
import path from 'path';

import { Client } from 'pg';

import { TEST_DATABASE_URL } from '../setup/env';

/**
 * T132 (079 WP-04): the two models and the two tables say the same thing.
 *
 * A Prisma model that does not match its migration is worse than no model, because a reader then trusts the schema while the database says something
 * else. Two halves, because no single check covers both:
 *
 * 1. **Prisma is asked.** `migrate diff` compares the migrated database against the data model. It is *not* required to be empty, and that is the
 *    point: this database carries 296 lines of known, explained drift in `prisma/schema-drift-baseline.json` - foreign keys and indexes that the raw
 *    SQL names one way and Prisma names another - so an empty diff is unreachable and asserting it would fail for reasons that have nothing to do with
 *    these two tables. What is required is that the diff proposes nothing at all about `installation_transfers` or `installation_certificates`: no
 *    `Changed the ... table` header for them, and no statement naming them. That is the property worth having - Prisma will never propose to drop or
 *    alter these tables - and it holds whatever the baseline does.
 *
 *    The whole-baseline guard is `scripts/check-schema-drift.mjs`, run by the migrations job: it holds the 296 lines to their exact counts, hashes and
 *    table lists, so a new line anywhere fails it. This case is the scoped one, at the place someone changing these tables will look, and it reads the
 *    database rather than the migrations so it catches a table that was created and then altered by hand.
 *
 * 2. **The database is read.** Prisma cannot express the partial unique index on `installation_certificates` (`WHERE is_current`), so the diff is blind
 *    to it by construction. Reading `pg_attribute` and `pg_index` covers what the diff cannot: the columns, their types, their nullability, their
 *    defaults, and every index on the two tables including that predicate. The expected values below are literals copied from
 *    `prisma/migrations/20261229120000_installation_transfers/migration.sql` and `20261229190000_installation_transfer_downtime/migration.sql`, not read
 *    back from the same place they are compared against, so a
 *    migration edited without its model - or a model edited without its migration - fails here.
 *
 * Neither half says anything about whether an unreachable old host is fenced. They say the record is the shape the code thinks it is.
 */

const TRANSFERS = 'installation_transfers';
const CERTIFICATES = 'installation_certificates';

interface Diff {
  status: number;
  output: string;
}

/** Run the comparison, and keep the exit code: 0 means no drift, 2 means drift, anything else is Prisma failing, which is not a verdict. */
const runDiff = (): Diff => {
  const server = path.resolve(__dirname, '../..');
  try {
    const stdout = execFileSync(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['--no-install', 'prisma', 'migrate', 'diff', '--from-url', TEST_DATABASE_URL, '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code'],
      { cwd: server, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }
    );
    return { status: 0, output: stdout };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? 1, output: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
};

/** The tables the diff says it would change, read the way `scripts/check-schema-drift.mjs` reads them: one header line per changed table. */
const changedTables = (output: string): string[] => {
  const tables: string[] = [];
  for (const line of output.split('\n')) {
    const header = line.match(/^\[.\]\s+Changed the `([^`]+)` table/);
    if (header) tables.push(header[1]);
  }
  return tables;
};

// Type aliases rather than interfaces: `pg`'s `query<T>` wants a row type assignable to `{ [column: string]: any }`, which an interface is not.
type Column = {
  name: string;
  type: string;
  notNull: boolean;
  fallback: string | null;
};

type Index = {
  name: string;
  unique: boolean;
  primary: boolean;
  columns: string[];
  predicate: string | null;
};

/** `now()` and `CURRENT_TIMESTAMP` are the same default written two ways; `pg_get_expr` and the migration need not agree on which spelling. */
const normalizeDefault = (value: string | null): string | null => (value === null ? null : value.replace(/\bnow\(\)/gi, 'CURRENT_TIMESTAMP'));

describe('the transfer models and the transfer tables agree', () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it('gives prisma nothing to propose about the two tables, though it has 296 lines of known drift elsewhere', () => {
    const { status, output } = runDiff();

    // 1 is "prisma did not run" (a bad URL, a missing binary), and it must not read as agreement. 0 and 2 are both answers.
    expect([0, 2]).toContain(status);

    // The control: there is drift, and the reader finds it. Without this, an output this case failed to parse would pass the two assertions below by
    // being empty, which is the way a check like this goes quietly green. A status of 0 means the database matches the model outright, and then there
    // is nothing to read - that is the one case where an empty answer is the right one.
    const tables = changedTables(output);
    if (status === 2) expect(tables.length).toBeGreaterThan(0);

    // Neither table may appear as a changed table, and no emitted statement may name either one. The second is the stronger reading of the same
    // property: it catches a statement about one of these tables filed under another table's header.
    expect(tables).not.toContain(TRANSFERS);
    expect(tables).not.toContain(CERTIFICATES);
    expect(output).not.toMatch(/installation_transfers/);
    expect(output).not.toMatch(/installation_certificates/);
  }, 180_000);

  it('has the columns, the nullability and the defaults the migration writes', async () => {
    const columns = await client.query<Column>(
      `SELECT a.attname AS name,
              format_type(a.atttypid, a.atttypmod) AS type,
              a.attnotnull AS "notNull",
              pg_get_expr(d.adbin, d.adrelid) AS fallback
         FROM pg_attribute a
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY a.attnum`,
      [TRANSFERS]
    );

    expect(columns.rows.map((row) => ({ ...row, fallback: normalizeDefault(row.fallback) }))).toEqual([
      { name: 'id', type: 'character varying(36)', notNull: true, fallback: null },
      { name: 'from_installation', type: 'character varying(120)', notNull: true, fallback: null },
      { name: 'to_installation', type: 'character varying(120)', notNull: true, fallback: null },
      { name: 'certificate_thumbprint', type: 'character varying(64)', notNull: true, fallback: null },
      { name: 'previous_thumbprint', type: 'character varying(64)', notNull: false, fallback: null },
      { name: 'recovery_point', type: 'character varying(400)', notNull: false, fallback: null },
      { name: 'backup_age_seconds', type: 'integer', notNull: false, fallback: null },
      { name: 'state', type: 'character varying(20)', notNull: true, fallback: `'requested'::character varying` },
      { name: 'terms', type: 'jsonb', notNull: false, fallback: null },
      { name: 'requested_at', type: 'timestamp(3) without time zone', notNull: true, fallback: 'CURRENT_TIMESTAMP' },
      { name: 'requested_by', type: 'character varying(120)', notNull: false, fallback: null },
      { name: 'approved_at', type: 'timestamp(3) without time zone', notNull: false, fallback: null },
      { name: 'approved_by', type: 'character varying(120)', notNull: false, fallback: null },
      { name: 'approved_reason', type: 'character varying(400)', notNull: false, fallback: null },
      { name: 'completed_at', type: 'timestamp(3) without time zone', notNull: false, fallback: null },
      { name: 'updated_at', type: 'timestamp(3) without time zone', notNull: true, fallback: 'CURRENT_TIMESTAMP' },
      // T132 slice 3, from `prisma/migrations/20261229190000_installation_transfer_downtime/migration.sql`: the two promises kept apart, and the
      // attestation that stands in for an unobserved isolation. All five are nullable because a record that has not been promoted, activated or
      // attested yet carries nothing in them, and null there means unknown rather than zero.
      { name: 'fence_closed_at', type: 'timestamp(3) without time zone', notNull: false, fallback: null },
      { name: 'downtime_seconds', type: 'integer', notNull: false, fallback: null },
      { name: 'isolation_attested_by', type: 'character varying(120)', notNull: false, fallback: null },
      { name: 'isolation_attested_at', type: 'timestamp(3) without time zone', notNull: false, fallback: null },
      { name: 'isolation_attestation', type: 'character varying(400)', notNull: false, fallback: null },
    ]);

    const certificateColumns = await client.query<Column>(
      `SELECT a.attname AS name,
              format_type(a.atttypid, a.atttypmod) AS type,
              a.attnotnull AS "notNull",
              pg_get_expr(d.adbin, d.adrelid) AS fallback
         FROM pg_attribute a
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY a.attnum`,
      [CERTIFICATES]
    );

    expect(certificateColumns.rows.map((row) => ({ ...row, fallback: normalizeDefault(row.fallback) }))).toEqual([
      { name: 'id', type: 'character varying(36)', notNull: true, fallback: null },
      { name: 'installation', type: 'character varying(120)', notNull: true, fallback: null },
      { name: 'thumbprint', type: 'character varying(64)', notNull: true, fallback: null },
      { name: 'is_current', type: 'boolean', notNull: true, fallback: 'false' },
      { name: 'recorded_at', type: 'timestamp(3) without time zone', notNull: true, fallback: 'CURRENT_TIMESTAMP' },
      { name: 'retired_at', type: 'timestamp(3) without time zone', notNull: false, fallback: null },
      { name: 'transfer_id', type: 'character varying(36)', notNull: false, fallback: null },
    ]);
  });

  it('has every index the migration creates, including the partial predicate Prisma cannot express', async () => {
    const indexes = async (table: string) => {
      const result = await client.query<Index>(
        `SELECT c.relname AS name,
                i.indisunique AS "unique",
                i.indisprimary AS "primary",
                ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, true) FROM generate_series(1, i.indnkeyatts) k) AS columns,
                pg_get_expr(i.indpred, i.indrelid) AS predicate
           FROM pg_index i
           JOIN pg_class c ON c.oid = i.indexrelid
          WHERE i.indrelid = $1::regclass
          ORDER BY c.relname`,
        [table]
      );
      // The predicate is compared as text, so the quoting Postgres chooses is not a difference: `is_current` and `"is_current"` are one predicate.
      return result.rows.map((row) => ({ ...row, predicate: row.predicate === null ? null : row.predicate.replace(/"/g, '') }));
    };

    expect(await indexes(TRANSFERS)).toEqual([
      { name: 'installation_transfers_pkey', unique: true, primary: true, columns: ['id'], predicate: null },
      { name: 'installation_transfers_state_idx', unique: false, primary: false, columns: ['state'], predicate: null },
    ]);

    expect(await indexes(CERTIFICATES)).toEqual([
      // The one Prisma cannot see: one current certificate per installation, refused by the engine.
      { name: 'installation_certificates_current', unique: true, primary: false, columns: ['installation'], predicate: 'is_current' },
      { name: 'installation_certificates_installation_idx', unique: false, primary: false, columns: ['installation'], predicate: null },
      { name: 'installation_certificates_pkey', unique: true, primary: true, columns: ['id'], predicate: null },
      { name: 'installation_certificates_thumbprint', unique: true, primary: false, columns: ['installation', 'thumbprint'], predicate: null },
    ]);
  });
});
