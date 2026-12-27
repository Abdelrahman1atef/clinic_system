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
 * Every text-like and bytea column in every user schema, with the schema and table it belongs to.
 *
 * Every schema, not `public`: a dump carries `pgboss` as well, and `job.data` is where a value could land without the identity code ever touching it -
 * this repository's own backup-role test asserts the dump contains the queue schema, so it is part of what a backup carries by the codebase's standard
 * rather than by this case's opinion.
 */
const searchableColumns = async (): Promise<Array<{ schema: string; table: string; column: string; binary: boolean }>> =>
  prisma.$queryRaw<Array<{ schema: string; table: string; column: string; binary: boolean }>>`
    SELECT table_schema AS "schema", table_name AS "table", column_name AS "column", (data_type = 'bytea') AS "binary"
    FROM information_schema.columns
    WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
      AND data_type IN ('text', 'character varying', 'character', 'json', 'jsonb', 'bytea')
    ORDER BY table_schema, table_name, column_name`;

/**
 * Which columns contain `fragment`, searched with SQL so the whole value is compared and nothing is truncated on the way out. A `bytea` column is
 * rendered with `encode(..., 'escape')`, which keeps the bytes as text - comparing `::text` would render them as hex and a base64 body stored as bytes
 * would never match.
 */
const columnsContaining = async (fragment: string): Promise<string[]> => {
  const found: string[] = [];
  for (const { schema, table, column, binary } of await searchableColumns()) {
    const rendered = binary ? `encode("${column}", 'escape')` : `"${column}"::text`;
    const rows = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM "${schema}"."${table}" WHERE ${rendered} LIKE $1`,
      `%${fragment}%`,
    );
    if (Number(rows[0]?.n ?? 0) > 0) found.push(`${schema}.${table}.${column}`);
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
