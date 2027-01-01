import { config as loadEnv } from 'dotenv';
loadEnv();

import { PrismaClient } from '@prisma/client';

import { status, type LicenceStatus } from '../modules/licence/licence.service';

/**
 * What this installation's licence permits, for a caller that is not the server: the update gate, and a person at a command prompt.
 *
 * The update gate runs in PowerShell, and PowerShell 5.1 has no Ed25519 verification to check a signature with. Rather than re-implement the format
 * in a second language - the way two implementations of one signature drift, and the day they disagree every clinic's updates stop - the gate calls
 * this and reads its exit code. The verification therefore happens exactly once, in the code that already proves licences for the screen.
 *
 * Exit codes, a contract the gate's sentences are written from:
 *
 *   0  licensed - updates are open (valid, warning, or a clock that is behind while the period is running)
 *   4  the paid period has ended - updates closed, clinical use and local backup unaffected
 *   5  no licence file - updates closed
 *   6  the licence could not be proven - updates closed
 *   7  this installation has no identity, so no licence can be bound to it - updates closed
 *   3  this installation carries no licence at all (hosted, or a data root that is not configured)
 *   1  the check itself failed
 *
 * It prints the state, the period and the sentence the screen would show, so a support call reads the same words as the Owner.
 */
const codeFor = (result: LicenceStatus): number => {
  if (!result.configured) return 3;
  switch (result.state) {
    case 'valid':
    case 'warning':
    case 'clock-backwards':
      return 0;
    case 'lapsed':
      return 4;
    case 'absent':
      return 5;
    case 'tampered':
      return 6;
    case 'unbound':
      return 7;
    default:
      return 1;
  }
};

const main = async (): Promise<void> => {
  const url = process.env.DATABASE_BYPASS_URL ?? process.env.DATABASE_URL;
  const client = url === undefined ? new PrismaClient() : new PrismaClient({ datasourceUrl: url });
  try {
    const result = await status();
    const code = codeFor(result);
    console.log(`licence: ${result.state}${result.configured ? '' : ' (this installation carries no licence)'}`);
    console.log(`updates: ${result.gates.updates ? 'open' : 'closed'}; clinical use: open; local backup: open`);
    console.log(result.reason);
    if (result.installation !== null) console.log(`installation ${result.installation.identifier}; key fingerprint ${result.installation.fingerprint}`);
    process.exitCode = code;
  } catch (err) {
    console.error(`licence-status: ${(err as Error).message}`);
    process.exitCode = 1;
  } finally {
    await client.$disconnect();
  }
};

void main();
