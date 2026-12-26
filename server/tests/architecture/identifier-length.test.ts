import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * 079: Postgres cuts an identifier at 63 bytes, and Prisma does not.
 *
 * A descriptive index name of 64 characters is created truncated, Prisma expects it whole, and `prisma migrate diff` then reports the table as a **renamed
 * index** - a drift entry for a table that has no drift. That is how it surfaced the one time it happened: a baseline bumped by one, and someone had to
 * reason backwards from a rename nobody wrote. This case names the defect at the line that causes it instead.
 *
 * It reads the migrations, because that is where a name is actually written down. A name over the limit is a failure unless it is on {@link PINNED}, and
 * every pinned name has to still be there: the list cannot quietly rot into an allowlist for anything.
 *
 * Quoted and unquoted names both count - most policies and triggers in this tree are written `CREATE POLICY tenant_isolation ON ...` without quotes, and a
 * pattern that only read quoted names would have watched 195 objects pass by. Deliberately out of scope, so nobody assumes more than it does: table and type
 * names (`CREATE TABLE`, `CREATE TYPE`), column names, `ALTER ... RENAME`, and the trigger names the guard function builds at runtime - Postgres truncates
 * those too, but they are not written on a line this case can read, and a guard that pretended to cover them would be the more dangerous thing.
 */
const LIMIT = 63;
const MIGRATIONS = join(__dirname, '../../prisma/migrations');

/**
 * `CREATE [UNIQUE] INDEX`, `ADD CONSTRAINT`, inline `CONSTRAINT`, `CREATE TRIGGER` and `CREATE POLICY` - every place a migration names an object - quoted or
 * bare. Both arms matter: 76 policies, 64 triggers and 22 indexes in this tree are written without quotes, and a guard that read only the quoted ones would
 * have been watching a third of the objects it claims to.
 */
const NAMED =
  /(?:CREATE(?:\s+OR\s+REPLACE)?(?:\s+UNIQUE)?\s+INDEX|ADD\s+CONSTRAINT|CONSTRAINT|CREATE\s+TRIGGER|CREATE\s+POLICY)\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))/g;

interface Named {
  migration: string;
  line: number;
  name: string;
  bytes: number;
}

/**
 * Names written before this case existed. Each one is created truncated today; renaming a landed constraint is a migration of its own, with its own drift
 * decision, so this PR adds the guard rather than twelve renames. Every entry is listed in full so the next person can see exactly what is grandfathered.
 *
 * **Retirement condition:** when one of these tables is renamed for another reason, its pin goes in that same commit - the name is being written again
 * anyway, so writing it under 63 bytes costs nothing and the list is meant to shrink. A pin with no expiry is a licence, and this is not one.
 */
const PINNED: readonly string[] = [
  '20261205100000_care_episodes: care_episodes_organization_id_responsible_provider_id_status_idx',
  '20261205100000_care_episodes: care_episodes_organization_id_responsible_receptionist_id_status_idx',
  '20261205110000_care_episode_assignment_workflow: care_episode_assignment_history_organization_id_episode_id_created_at_idx',
  '20261205110000_care_episode_assignment_workflow: care_episode_assignment_history_organization_id_episode_id_responsibility_revision_key',
  '20261205110000_care_episode_assignment_workflow: care_episode_transfer_offers_organization_id_episode_id_idempotency_key_key',
  '20261205110000_care_episode_assignment_workflow: care_episode_transfer_offers_organization_id_episode_id_status_idx',
  '20261205110000_care_episode_assignment_workflow: care_episode_transfer_offers_organization_id_target_user_id_status_expires_at_idx',
  '20261205122000_care_financial_requests: care_financial_requests_organization_id_branch_id_status_expires_at_idx',
  '20261205122000_care_financial_requests: care_financial_requests_organization_id_episode_id_idempotency_key_key',
  '20261205122000_care_financial_requests: care_financial_requests_organization_id_episode_id_status_created_at_idx',
  '20261205122000_care_financial_requests: care_financial_requests_organization_id_requester_id_status_created_at_idx',
  '20261225130000_procurement_requests_and_orders: procurement_order_rev_lines_organization_id_catalog_item_id_fkey',
];

const migrations = () => readdirSync(MIGRATIONS).filter((entry) => statSync(join(MIGRATIONS, entry)).isDirectory());

const everyNamed = (): Named[] => {
  const found: Named[] = [];
  for (const migration of migrations()) {
    const sql = readFileSync(join(MIGRATIONS, migration, 'migration.sql'), 'utf8');
    sql.split('\n').forEach((text, index) => {
      for (const match of text.matchAll(NAMED)) {
        const name = match[1] ?? match[2];
        found.push({ migration, line: index + 1, name, bytes: Buffer.byteLength(name, 'utf8') });
      }
    });
  }
  return found;
};

describe('every object a migration names fits in a Postgres identifier', () => {
  it('names no index, constraint, trigger or policy over 63 bytes that is not pinned', () => {
    // The failure names the migration, the line and the length, so the fix is one edit rather than a search.
    const over = everyNamed()
      .filter((named) => named.bytes > LIMIT)
      .filter((named) => !PINNED.includes(`${named.migration}: ${named.name}`))
      .map((named) => `${named.migration} line ${named.line}: "${named.name}" is ${named.bytes} bytes`);
    expect(over).toEqual([]);
  });

  it('still finds the names, so a broken pattern cannot pass as a clean tree', () => {
    // Without this the case above would go green the day the regex stopped matching anything, which is the failure mode a guard like this has.
    const named = everyNamed();
    expect(named.length).toBeGreaterThan(1000);
    // And the pinned list has to describe the tree: a name that is gone is a line to delete, not a licence that quietly widens.
    const seen = new Set(named.map((entry) => `${entry.migration}: ${entry.name}`));
    expect(PINNED.filter((entry) => !seen.has(entry))).toEqual([]);
  });
});
