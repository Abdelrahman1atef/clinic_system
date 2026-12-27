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
 * nothing about what a dump of the whole database would carry. A dump is every text column of every table serialised, so this case enumerates those
 * columns from `information_schema` and searches each one for the key's material. That is stronger than searching one dump file: a column the identity
 * code never touches cannot hide the key either.
 *
 * The public half is asserted first, as a control. A search that finds nothing at all would "prove" the private half is missing for the same reason, and
 * the case would read as coverage while testing nothing.
 */
const KEYS = mkdtempSync(join(tmpdir(), 'installation-dump-'));

/** The base64 body of a PEM without its header and footer lines: what a column would carry if the key leaked into one. */
const bodyOf = (pem: string): string => pem.split('\n').filter((line) => line !== '' && !line.startsWith('-----')).join('');

/** A 40-character window from the middle of a key body: far past the header, and long enough that a match cannot be chance. */
const middle = (body: string): string => body.slice(Math.floor(body.length / 2) - 20, Math.floor(body.length / 2) + 20);

/** Every text-like column in the public schema, with the table it belongs to. */
const textColumns = async (): Promise<Array<{ table: string; column: string }>> =>
  prisma.$queryRaw<Array<{ table: string; column: string }>>`
    SELECT table_name AS "table", column_name AS "column"
    FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type IN ('text', 'character varying', 'character', 'json', 'jsonb')
    ORDER BY table_name, column_name`;

/** Which columns contain `fragment`, searched with SQL so the whole value is compared and nothing is truncated on the way out. */
const columnsContaining = async (fragment: string): Promise<string[]> => {
  const found: string[] = [];
  for (const { table, column } of await textColumns()) {
    const rows = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM "${table}" WHERE "${column}"::text LIKE $1`,
      `%${fragment}%`,
    );
    if (Number(rows[0]?.n ?? 0) > 0) found.push(`${table}.${column}`);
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
    expect(await columnsContaining(publicFragment)).toEqual(['installation_identities.public_key']);
    // And the assertion the case exists for.
    expect(await columnsContaining(privateFragment)).toEqual([]);
  }, 120_000);
});
