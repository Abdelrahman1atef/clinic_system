/**
 * T038-02 (079 WP-05): record a fact about custody of the backup key.
 *
 * This is a CLI rather than a route on purpose. The record is the installation's evidence of who holds the key that opens every backup, so the
 * running application must not be able to author it - `db-roles.ts` revokes the writes from `clinic_app`, and this script runs on the owner
 * connection. A change of custody needs two named people from the clinic, and the same person twice is one person.
 *
 *   node dist/cli/custody-record.js --kind established --recipient age1... --by "Owner name" \
 *     [--second-copy --second-copy-place "safe at the clinic" --holder-primary "Dr A" --holder-second "Dr B"] \
 *     [--change-from age1... --approver-one "Dr A" --approver-two "Dr B"] \
 *     [--drill-at 2026-12-17T09:00:00Z] [--reason "why, for a lost-key record"]
 */
import { CustodyRefusal, record } from '../modules/backup-key/backup-key.service';
import type { CustodyKind } from '../modules/backup-key/backup-key.rules';
import prisma from '../config/db';

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? undefined : argv[at + 1];
};
const has = (name: string) => argv.includes(`--${name}`);

const usage = `custody-record: --kind established|change|drill|lost --recipient <age recipient> --by "<name>" [options]`;

const main = async () => {
  const kind = flag('kind') as CustodyKind | undefined;
  if (!kind || !['established', 'change', 'drill', 'lost'].includes(kind)) {
    process.stderr.write(`${usage}\n`);
    process.exitCode = 2;
    return;
  }
  const drillAt = flag('drill-at');
  try {
    const row = await record({
      kind,
      recorded_by: flag('by') ?? '',
      recipient: flag('recipient') ?? '',
      previous_recipient: flag('change-from') ?? null,
      approver_one: flag('approver-one') ?? null,
      approver_two: flag('approver-two') ?? null,
      reason: flag('reason') ?? null,
      proven_drill_at: drillAt ? new Date(drillAt) : null,
      attested_second_copy: has('second-copy') ? true : null,
      attested_second_copy_place: flag('second-copy-place') ?? null,
      attested_holder_primary: flag('holder-primary') ?? null,
      attested_holder_second: flag('holder-second') ?? null,
      attested_checked_at: flag('checked-at') ? new Date(flag('checked-at') as string) : null,
    });
    process.stdout.write(`custody-record: recorded ${row.kind} for ${row.recipient}\n`);
  } catch (err) {
    if (err instanceof CustodyRefusal) {
      process.stderr.write(`custody-record: refused (${err.code})\n`);
      process.exitCode = 1;
      return;
    }
    throw err;
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
};

void main();
