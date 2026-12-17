#!/usr/bin/env node
/**
 * T039-01 (079 WP-05, spec §19.5 step 12): activate a recovered installation.
 *
 * The owner's decision of 2026-12-17: activation is a **local procedure** run on the recovered machine, with the operator's name and a reason,
 * recorded on the installation and in its log. There is no vendor code and no control-plane dependency. It protects against accident and
 * forgetfulness — a recovered copy cannot quietly start taking writes — and not against an insider: anyone holding the disk and the key can
 * produce a "recovered" installation that looks authorised, and the record names an operator it cannot verify. The real fence against two
 * writable authorities is retiring the old machine, which the product cannot check either. `docs/operations/recovery.md` says all of this
 * where an operator will read it.
 *
 *   node dist/cli/recovery-activate.js --operator "<name>" --reason "<why this installation may take writes again>"
 */
import { activate, currentRole } from '../shared/installation-state/installation-state.repository';
import { ownerOnlyRefusal } from '../shared/installation-state/installation-state.rules';
import { logEvent } from '../shared/log/events';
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
    process.stderr.write('recovery-activate: --operator is required (the name recorded on the installation)\n');
    process.exit(1);
  }
  if (!reason) {
    process.stderr.write('recovery-activate: --reason is required (why this installation may take writes again)\n');
    process.exit(1);
  }
  if (operator.length > 120 || reason.length > 400) {
    process.stderr.write('recovery-activate: --operator is at most 120 characters and --reason at most 400\n');
    process.exit(1);
  }

  const roleRefusal = ownerOnlyRefusal(await currentRole(), 'recovery-activate');
  if (roleRefusal) {
    process.stderr.write(roleRefusal);
    process.exit(1);
  }

  const state = await activate({ operator, reason });
  logEvent('installation.activated', {
    operator,
    reason,
    session_epoch: state.session_epoch?.toISOString() ?? null,
    armed_at: state.armed_at?.toISOString() ?? null,
  });
  process.stdout.write(
    `recovery-activate: installation is LIVE again (activated ${state.activated_at?.toISOString()} by ${operator}).\n` +
      'recovery-activate: every session issued before now is refused, including the ones opened while it was read-only.\n' +
      'recovery-activate: retire the previous host before this installation is used — nothing here can check that it is gone.\n',
  );
};

main()
  .then(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  })
  .catch(async (err: Error) => {
    logger.error('recovery-activate failed', { error: err.message });
    process.stderr.write(`recovery-activate: ${err.message}\n`);
    await prisma.$disconnect().catch(() => undefined);
    redis.disconnect();
    process.exit(1);
  });
