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
 *
 * Exit codes: 0 activated and reported; 1 refused or failed before the commit, the clinic is still read-only; 3 **the activation committed and
 * the command could not finish reporting it** - the clinic is live, do not restore again. Exit 3 is this command's meaning and not the family's:
 * `target-guard.sh` uses 3 for "the destination is on the same disk", and the DACL step inside `restore.ts` uses it for a grant that did not
 * land. Those are different processes and nothing collides today, but do not carry "3 means activated" to either of them.
 */


import os from 'os';

import { ActivationCommittedError, activate, activationExitCode, currentRole } from '../shared/installation-state/installation-state.repository';
import { ownerOnlyRefusal } from '../shared/installation-state/installation-state.rules';
import { identityKeyCandidates, probeKeyFile, resolveIdentityKeyFile } from '../shared/installation-identity/identity-key';
import { logEvent } from '../shared/log/events';
import { logger } from '../config/logger';
import prisma from '../config/db';
import redis from '../config/redis';

/**
 * Where this machine's identity key is when nobody says: `resolveIdentityKeyFile` owns the order, and the order is the whole of the decision - what a
 * person or a service stated, then `%ProgramData%\Kelancare\keys\identity.key` where the installer mints it today (#1138, #1156), then the derivation
 * from this file's own location, which is where an installation minted before that keeps its key. It is a function in `shared/` rather than three
 * `||`-joined expressions here because a fall-through that silently picks a different key is the failure this list exists to prevent, and a list can
 * be read in a test.
 */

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

  // Which path this is comes from the data and the disk, not from this flag: the transfer is required only when the restored data belongs to
  // another computer. `--identity-key` is the key file on this machine, and its match is what makes a restore a same-host restore.
  const transferId = value('transfer')?.trim() || undefined;
  const identityKeyFile = resolveIdentityKeyFile({
    flag: value('identity-key'),
    env: process.env.IDENTITY_KEY_FILE,
    platform: process.platform,
    cliDir: __dirname,
    probe: probeKeyFile,
    programData: process.env.ProgramData,
  });
  // The account this is running as, for the sentence when the key is there and cannot be read. A restore runs this inside the recovery service, so
  // the answer is usually `NT SERVICE\clinic-recovery` - the account an operator has to grant read access to.
  // The account comes from the process, not from the environment: `USERDOMAIN` and `USERNAME` are set for an interactive shell and can be absent,
  // empty or stale under a service manager, and a sentence that names the wrong account sends an operator to grant the wrong one. `userInfo()` asks
  // the operating system what this process is running as.
  const runningAs = os.userInfo().username || undefined;
  // Where this command looked, for the refusal that has to say it: the same list the resolver walked, so a sentence that names paths names the ones
  // this run actually asked about.
  const keyCandidates = identityKeyCandidates({ platform: process.platform, cliDir: __dirname, programData: process.env.ProgramData });

  // T132 slice 3: an operator may attest that the old host was isolated. That is recorded as an attestation - a named person, when they said
  // it, and what they did - and it is not a fence timestamp: the downtime stays unknown, because nobody observed the moment it stopped.
  const attestedBy = value('isolation-attested-by')?.trim();
  const attestation = value('isolation-attestation')?.trim();
  // Blank is not an attestation. A flag given an empty string is an operator who has not said anything, and recording `''` as the person
  // who isolated the old host would be evidence that names nobody.
  if (attestedBy !== undefined && attestedBy === '') {
    process.stderr.write('recovery-activate: --isolation-attested-by was given but is empty; name the person who isolated the old host\n');
    process.exit(1);
  }
  if (attestation !== undefined && attestation === '') {
    process.stderr.write('recovery-activate: --isolation-attestation was given but is empty; say what was done to the old host\n');
    process.exit(1);
  }
  if ((attestedBy === undefined) !== (attestation === undefined)) {
    process.stderr.write(
      'recovery-activate: --isolation-attested-by and --isolation-attestation go together (who says the old host was isolated, and what they did)\n'
    );
    process.exit(1);
  }

  const activated = await activate({ operator, reason, transferId, attestedBy, attestation, identityKeyFile, runningAs, keyCandidates });
  const state = activated.state;
  logEvent('installation.activated', {
    operator,
    reason,
    path: activated.path,
    transfer_id: activated.path === 'move' ? activated.transferId : null,
    downtime_seconds: activated.path === 'move' ? activated.downtimeSeconds : null,
    backup_age_seconds: activated.path === 'move' ? activated.backupAgeSeconds : null,
    session_epoch: state.session_epoch?.toISOString() ?? null,
    armed_at: state.armed_at?.toISOString() ?? null,
  });
  process.stdout.write(
    `recovery-activate: installation is LIVE again (activated ${state.activated_at?.toISOString()} by ${operator}).\n` +
      'recovery-activate: every session issued before now is refused, including the ones opened while it was read-only.\n' +
      'recovery-activate: retire the previous host before this installation is used — nothing here can check that it is gone.\n' +
      (activated.path === 'same-host'
        ? 'recovery-activate: this was a restore onto the computer the clinic came from - the data carried this installation\'s identity and ' +
          'the key matched it - so no transfer was cited and no downtime is recorded.\n' +
          (activated.ignoredTransferId === null
            ? ''
            : `recovery-activate: the transfer ${activated.ignoredTransferId} was not used: nothing moved, so there is no move for it to ` +
              'authorise and its record is unchanged.\n')
        : `recovery-activate: recorded under transfer ${activated.transferId}: the clinic was down for ` +
          `${activated.downtimeSeconds === null ? 'an unrecorded time' : `${activated.downtimeSeconds}s`}, and the ` +
          `backup it was restored from was ${activated.backupAgeSeconds === null ? 'of unrecorded age' : `${activated.backupAgeSeconds}s old`} ` +
          'when the transfer started. The two are separate promises and are not added together.\n'),
  );
};

main()
  .then(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  })
  .catch(async (err: Error) => {
    // A failure after the commit is not an activation failure. It exits 3, not 1, so a caller - and the restore that runs this - can tell
    // "the clinic is live and the report failed" from "the clinic is still read-only", and no operator is sent to restore again.
    if (err instanceof ActivationCommittedError) {
      logger.error('recovery-activate committed but could not report', { error: err.message });
      process.stderr.write(`recovery-activate: ${err.message}\n`);
      await prisma.$disconnect().catch(() => undefined);
      redis.disconnect();
      process.exit(activationExitCode(err));
    }
    logger.error('recovery-activate failed', { error: err.message });
    process.stderr.write(`recovery-activate: ${err.message}\n`);
    await prisma.$disconnect().catch(() => undefined);
    redis.disconnect();
    process.exit(activationExitCode(err));
  });
