#!/usr/bin/env node
/**
 * T039-01 (079 WP-05, spec §19.5 steps 9 and 11): arm a recovered installation.
 *
 * `restore.sh --recovery` runs this after the data load and before `verify-restore`, so the installation that comes up is **read-only** and
 * every session minted before the restore is refused. Activation is a separate, deliberate step (the step-12 decision, not built yet), so a
 * restore can never quietly produce a writable clinic on replacement hardware while the old host may still be alive.
 *
 * It writes `installation_states` (one row, in the dump) and deletes every session key in Redis, because Redis is not part of a backup and a
 * restore into a machine whose Redis survived would otherwise leave the old host's sessions working.
 *
 *   node dist/cli/recovery-arm.js --operator "<name>" --reason "<why this restore was made>"
 */
import { arm, currentRole } from '../shared/installation-state/installation-state.repository';
import { ownerOnlyRefusal } from '../shared/installation-state/installation-state.rules';
import { logger } from '../config/logger';
import prisma from '../config/db';
import redis from '../config/redis';

const args = process.argv.slice(2);
const value = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const main = async () => {
  const operator = value('operator')?.trim();
  const reason = value('reason')?.trim();
  if (!operator) {
    process.stderr.write('recovery-arm: --operator is required (the name recorded in installation_states)\n');
    process.exit(1);
  }
  if (!reason) {
    process.stderr.write('recovery-arm: --reason is required (what happened, so the recovered installation can explain itself)\n');
    process.exit(1);
  }
  if (operator.length > 120 || reason.length > 400) {
    process.stderr.write('recovery-arm: --operator is at most 120 characters and --reason at most 400\n');
    process.exit(1);
  }

  const roleRefusal = ownerOnlyRefusal(await currentRole(), 'recovery-arm');
  if (roleRefusal) {
    process.stderr.write(roleRefusal);
    process.exit(1);
  }

  const state = await arm({ operator, reason });
  process.stdout.write(
    `recovery-arm: installation is RECOVERED and read-only (armed ${state.armed_at?.toISOString()}, session epoch ${state.session_epoch?.toISOString()}).\n` +
      'recovery-arm: every session issued before this moment is refused; writes are refused until the installation is activated.\n',
  );
};

main()
  .then(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  })
  .catch(async (err: Error) => {
    logger.error('recovery-arm failed', { error: err.message });
    process.stderr.write(`recovery-arm: could not arm the recovered installation: ${err.message}\n`);
    await prisma.$disconnect().catch(() => undefined);
    redis.disconnect();
    process.exit(1);
  });
