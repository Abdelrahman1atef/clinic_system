import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { mint } from '../../src/shared/installation-identity/installation-identity.mint';

/**
 * 079 WP-04 T031-05 (OPS-05 §1.3): the private key is absent from what a backup carries, and the check searches the data rather than trusting the code
 * path.
 *
 * The case it replaces said "never puts the private key in the database" and asked the identity row - which proves what the code writes today and
 * nothing about what a dump of the whole database would carry. A dump is every schema of the database serialised, so this case enumerates every text-like
 * and bytea column in every user schema - `public`, `pgboss` and any other - and searches each one for the key's material. That is stronger than
 * searching one dump file: a column the identity code never touches cannot hide the key either, and the queue schema is the one this repository's own
 * backup-role test says a dump carries.
 *
 * The public half is asserted first, as a control. A search that finds nothing at all would "prove" the private half is missing for the same reason, and
 * the case would read as coverage while testing nothing.
 */
const KEYS = mkdtempSync(join(tmpdir(), 'installation-dump-'));

/** The base64 body of a PEM without its header and footer lines: what a column would carry if the key leaked into one. */
const bodyOf = (pem: string): string => pem.split('\n').filter((line) => line !== '' && !line.startsWith('-----')).join('');

/** A 40-character window from the middle of a key body: far past the header, and long enough that a match cannot be chance. */
const middle = (body: string): string => body.slice(Math.floor(body.length / 2) - 20, Math.floor(body.length / 2) + 20);

/**
 * Every searchable column, grouped by the table it lives in - one entry per table rather than one per column.
 *
 * The first version asked one `count(*)` per column, and `public` alone has 3023 of them: two cases issued about nine thousand round trips, and on CI
 * the shard sat inside its test step for half an hour. A guard that costs more than the thing it guards is a guard that gets deleted, so the search asks
 * the question once per table and only narrows to columns for the tables that matched.
 */
const searchableTables = async (): Promise<Array<{ schema: string; table: string; columns: Array<{ column: string; binary: boolean }> }>> => {
  const rows = await prisma.$queryRaw<Array<{ schema: string; table: string; column: string; binary: boolean }>>`
    SELECT table_schema AS "schema", table_name AS "table", column_name AS "column", (data_type = 'bytea') AS "binary"
    FROM information_schema.columns
    WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
      AND data_type IN ('text', 'character varying', 'character', 'json', 'jsonb', 'bytea')
    ORDER BY table_schema, table_name, column_name`;
  const tables = new Map<string, { schema: string; table: string; columns: Array<{ column: string; binary: boolean }> }>();
  for (const row of rows) {
    const key = `${row.schema}.${row.table}`;
    if (!tables.has(key)) tables.set(key, { schema: row.schema, table: row.table, columns: [] });
    tables.get(key)!.columns.push({ column: row.column, binary: row.binary });
  }
  return [...tables.values()];
};

/** One column rendered as text. `bytea` goes through `encode(..., 'escape')`: `::text` would render bytes as hex and a base64 body would never match. */
const rendered = (column: { column: string; binary: boolean }): string =>
  column.binary ? `encode("${column.column}", 'escape')` : `"${column.column}"::text`;

/** Which columns contain `fragment`: one query per table, and a per-column pass only for the tables that matched. */
const columnsContaining = async (fragment: string): Promise<string[]> => {
  const found: string[] = [];
  for (const { schema, table, columns } of await searchableTables()) {
    const all = columns.map((column) => `coalesce(${rendered(column)}, '')`).join(" || '|' || ");
    const rows = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM "${schema}"."${table}" WHERE (${all}) LIKE $1`,
      `%${fragment}%`,
    );
    if (Number(rows[0]?.n ?? 0) === 0) continue;
    for (const column of columns) {
      const hit = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
        `SELECT count(*) AS n FROM "${schema}"."${table}" WHERE ${rendered(column)} LIKE $1`,
        `%${fragment}%`,
      );
      if (Number(hit[0]?.n ?? 0) > 0) found.push(`${schema}.${table}.${column.column}`);
    }
  }
  return found;
};

beforeAll(resetDb);
afterAll(async () => {
  rmSync(KEYS, { recursive: true, force: true });
  await disconnectDb();
});

describe('what a backup would carry (T031-05, OPS-05 §1.3)', () => {
  it('carries the public key and never the private one, searched column by column', async () => {
    const keyFile = join(KEYS, 'identity.pem');
    const { identity } = await mint({ keyFile, mintedBy: 'test-operator' });

    const privateFragment = middle(bodyOf(readFileSync(keyFile, 'utf8')));
    const publicFragment = middle(bodyOf(identity.publicKey));
    expect(privateFragment).toHaveLength(40);
    expect(publicFragment).toHaveLength(40);

    // The control: the database does carry this installation's identity, so the search works and the negative below means something.
    expect(await columnsContaining(publicFragment)).toEqual(['public.installation_identities.public_key']);
    // And the assertion the case exists for.
    expect(await columnsContaining(privateFragment)).toEqual([]);
  }, 120_000);

  it('finds a value in a schema that is not `public`, so "every user schema" is something the suite fails on', async () => {
    // The case above searches whatever schemas exist, and on this machine that is only `public` - so narrowing the query back to one schema would leave
    // it green. This case makes a second schema exist and puts a value in it: if the search ever stops reading beyond `public`, this is what fails.
    const fragment = 'sweep-probe-fragment-0123456789abcdef';
    await prisma.$executeRawUnsafe('CREATE SCHEMA IF NOT EXISTS sweep_probe');
    await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "sweep_probe"."rows" ("payload" text)');
    try {
      await prisma.$executeRawUnsafe('INSERT INTO "sweep_probe"."rows" ("payload") VALUES ($1)', fragment);
      expect(await columnsContaining(fragment)).toEqual(['sweep_probe.rows.payload']);
    } finally {
      await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS sweep_probe CASCADE');
    }
  }, 120_000);
});
