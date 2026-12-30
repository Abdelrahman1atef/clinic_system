import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { PrismaClient } from '@prisma/client';
import { Client } from 'pg';

import { promote } from '../../src/shared/installation-transfer/promotion';
import {
  ActivationCommittedError,
  activate,
  activationExitCode,
} from '../../src/shared/installation-state/installation-state.repository';
import { TEST_DATABASE_URL } from '../setup/env';

/**
 * T132 (079 WP-04), slice 3: the activation writes the transfer's downtime, in the same transaction that makes the installation live.
 *
 * The pure cases prove the rule and the arithmetic. This proves the wiring: that `activate` refuses without a completed transfer naming this
 * computer, and that a real activation stores the downtime on the record and returns the two promises as two numbers.
 *
 * The installation's own state row is the subject, so it is saved and restored around every case - this suite runs beside the rest of the
 * server suite and must not leave an installation armed or live for the next file.
 */

const IDENTITY = 'test-activation-identity';
const THIS_COMPUTER = 'test-activation-this-computer';
const TRANSFER = 'transfer-activation';

describe('an activation cites a completed transfer, and records the two promises', () => {
  let client: Client;
  // The operator's connection: `installation_transfers` is owner-only and the downtime is written to it. `activate` takes the client for
  // exactly this reason, and the CLI passes nothing because its process is already on the owner connection (`ownerOnlyRefusal` checks it).
  let owner: PrismaClient;
  // A real key file, so the question "does this machine hold the key for the identity in its data" is asked the way production asks it:
  // `createPublicKey` over the file, compared with the row. The row carries a different public key for the cross-host cases, so the answer
  // is false and the move path is the one taken.
  let keyDir: string;
  let keyFile: string;
  let matchingPublicKey: string;
  let savedState: { mode: string; armed_at: Date | null; session_epoch: Date | null; activated_at: Date | null } | null = null;
  let savedIdentity: string | null = null;

  const stateRow = async (): Promise<{ mode: string; downtime: number | null }> => {
    const rows = await client.query(
      `SELECT s.mode, t.downtime_seconds AS downtime FROM installation_states s
         LEFT JOIN installation_transfers t ON t.id = $1 WHERE s.id = 'installation'`,
      [TRANSFER]
    );
    return rows.rows[0];
  };

  const transfer = async (state: string, fenceAgoSeconds: number | null): Promise<void> => {
    await client.query('DELETE FROM installation_transfers WHERE id = $1', [TRANSFER]);
    await client.query(
      `INSERT INTO installation_transfers (id, from_installation, to_installation, certificate_thumbprint, state, backup_age_seconds, fence_closed_at, approved_at, approved_by)
       VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::int IS NULL THEN NULL ELSE now() - make_interval(secs => $7::int) END, now(), 'owner@activation.test')`,
      // The restored data carries the identity the clinic came from, so the transfer has to be the move of *that* computer's clinic: from the
      // identity in the row, to this computer. A transfer from somewhere else is a different move and is refused as one.
      [TRANSFER, IDENTITY, THIS_COMPUTER, 'E'.repeat(64), state, 4 * 60 * 60, fenceAgoSeconds]
    );
  };

  beforeAll(async () => {
    client = new Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
    owner = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
    const pair = generateKeyPairSync('ed25519');
    matchingPublicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    keyDir = mkdtempSync(path.join(tmpdir(), 'kelancare-activation-'));
    keyFile = path.join(keyDir, 'installation-key.pem');
    writeFileSync(keyFile, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), 'utf8');

    const state = await client.query(`SELECT mode, armed_at, session_epoch, activated_at FROM installation_states WHERE id = 'installation'`);
    savedState = state.rows[0] ?? null;
    await client.query(`INSERT INTO installation_states (id) VALUES ('installation') ON CONFLICT (id) DO NOTHING`);

    const identity = await client.query(`SELECT identifier FROM installation_identities WHERE id = 'installation'`);
    savedIdentity = identity.rows[0]?.identifier ?? null;
    await client.query(
      `INSERT INTO installation_identities (id, identifier, public_key, algorithm) VALUES ('installation', $1, 'test-key', 'ed25519')
       ON CONFLICT (id) DO UPDATE SET identifier = $1`,
      [IDENTITY]
    );
  });

  afterAll(async () => {
    await client.query('DELETE FROM installation_transfers WHERE id = $1', [TRANSFER]);
    if (savedState === null) {
      await client.query(`DELETE FROM installation_states WHERE id = 'installation'`);
    } else {
      await client.query(
        `UPDATE installation_states SET mode = $1, armed_at = $2, session_epoch = $3, activated_at = $4 WHERE id = 'installation'`,
        [savedState.mode, savedState.armed_at, savedState.session_epoch, savedState.activated_at]
      );
    }
    if (savedIdentity === null) {
      await client.query(`DELETE FROM installation_identities WHERE id = 'installation'`);
    } else {
      await client.query(`UPDATE installation_identities SET identifier = $1 WHERE id = 'installation'`, [savedIdentity]);
    }
    await client.end();
    await owner.$disconnect();
  });

  beforeEach(async () => {
    await client.query(
      `UPDATE installation_states SET mode = 'recovered', armed_at = now(), session_epoch = now(), activated_at = NULL WHERE id = 'installation'`
    );
    // The key the row carries is a fixture too, and a case that changes it changes it for every case after it: the same-host case puts this
    // machine's public key in the row, and without this the move cases that follow find a match and take the same-host path, passing or failing
    // for a reason that has nothing to do with what they name. Put back before each case rather than after the one that changes it, so the
    // order of the cases cannot matter.
    await client.query(`UPDATE installation_identities SET public_key = 'test-key' WHERE id = 'installation'`);
  });

  it('refuses a transfer that is only requested, and leaves the installation recovered', async () => {
    await transfer('requested', 60);

    await expect(
      activate({ operator: 'operator@activation.test', reason: 'moved to a new host', transferId: TRANSFER, identityKeyFile: keyFile }, owner)
    ).rejects.toThrow(/is still requested/);
    expect((await stateRow()).mode).toBe('recovered');
    expect((await stateRow()).downtime).toBeNull();
  });

  it('activates a same-host restore with no transfer and records no downtime', async () => {
    // The machine holds the key for the identity in its own data: the clinic was restored onto the computer it came from. Nothing moved, so
    // there is no transfer to cite and no outage to record - and no flag was passed to say so.
    await client.query(`UPDATE installation_identities SET public_key = $1 WHERE id = 'installation'`, [matchingPublicKey]);

    const activated = await activate({ operator: 'operator@activation.test', reason: 'restored after a disk failure', identityKeyFile: keyFile }, owner);

    expect(activated.state.mode).toBe('live');
    expect(activated.path).toBe('same-host');
    // Absent, not null: there is no transfer on this path, so there is nothing to report about one and nothing to dereference.
    expect('transferId' in activated).toBe(false);
    expect('downtimeSeconds' in activated).toBe(false);
    expect('backupAgeSeconds' in activated).toBe(false);
  });

  it('says the commit happened when the reporting after it fails, and exits 3 rather than 1', async () => {
    // The failure this exists for: the activation commits, the installation is live, and something in the reporting after the commit throws.
    // A command that exits 1 there sends an operator to restore again onto a machine that is already serving. The read-back is what throws,
    // identified by its own SQL, so the commit itself is untouched.
    await client.query(`UPDATE installation_identities SET public_key = $1 WHERE id = 'installation'`, [matchingPublicKey]);
    const failing = new Proxy(owner, {
      get(target, prop, receiver) {
        if (prop === '$queryRaw') {
          return (strings: TemplateStringsArray, ...values: unknown[]) => {
            if (strings.join('?').includes('FROM "installation_states" s')) throw new Error('the read-back could not be served');
            return (target.$queryRaw as unknown as (...args: unknown[]) => unknown)(strings, ...values);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as typeof owner;

    const failed = await activate(
      { operator: 'operator@activation.test', reason: 'restored after a disk failure', identityKeyFile: keyFile },
      failing
    ).catch((err: Error) => err);

    expect(failed).toBeInstanceOf(ActivationCommittedError);
    const message = (failed as Error).message;
    expect(message).toContain('is LIVE');
    expect(message).toContain('could not finish reporting it');
    expect(message).toContain('Do not restore again');
    expect(activationExitCode(failed)).toBe(3);
    // And the commit stands: the clinic is live, which is why the message says so rather than the code pretending nothing happened.
    expect((await stateRow()).mode).toBe('live');
  });

  it('writes nothing to a transfer cited on a same-host restore', async () => {
    // The reviewer's case: the path is decided by the data, so an operator who passes --transfer out of habit must not turn a same-host restore
    // into a move. The cited row keeps its state and its null downtime, and the result says the transfer was ignored.
    await client.query(`UPDATE installation_identities SET public_key = $1 WHERE id = 'installation'`, [matchingPublicKey]);
    await transfer('completed', 60);
    const before = await client.query(`SELECT state, downtime_seconds, fence_closed_at FROM installation_transfers WHERE id = $1`, [TRANSFER]);

    const activated = await activate(
      { operator: 'operator@activation.test', reason: 'restored after a disk failure', transferId: TRANSFER, identityKeyFile: keyFile },
      owner
    );

    expect(activated.path).toBe('same-host');
    if (activated.path !== 'same-host') throw new Error('unreachable');
    expect(activated.ignoredTransferId).toBe(TRANSFER);
    expect('downtimeSeconds' in activated).toBe(false);

    const after = await client.query(`SELECT state, downtime_seconds, fence_closed_at FROM installation_transfers WHERE id = $1`, [TRANSFER]);
    expect(after.rows[0].state).toBe(before.rows[0].state);
    expect(after.rows[0].downtime_seconds).toBeNull();
    expect(after.rows[0].fence_closed_at).toEqual(before.rows[0].fence_closed_at);
  });

  it('does not call a missing key file another computer', async () => {
    const refused = activate(
      { operator: 'operator@activation.test', reason: 'restored after a disk failure', identityKeyFile: path.join(keyDir, 'not-here.pem') },
      owner
    ).catch((err: Error) => err);

    const message = ((await refused) as Error).message;
    expect(message).toContain('does not exist');
    expect(message).not.toContain('which is another computer');
    expect((await stateRow()).mode).toBe('recovered');
  });

  it('refuses a transfer that moves the clinic to the computer the data is already from', async () => {
    await client.query('DELETE FROM installation_transfers WHERE id = $1', [TRANSFER]);
    await client.query(
      `INSERT INTO installation_transfers (id, from_installation, to_installation, certificate_thumbprint, state, backup_age_seconds, fence_closed_at, approved_at, approved_by)
       VALUES ($1, $2, $2, $3, 'completed', 600, now() - interval '1 minute', now(), 'owner@activation.test')`,
      [TRANSFER, IDENTITY, 'D'.repeat(64)]
    );

    const refused = activate(
      { operator: 'operator@activation.test', reason: 'moved to a new host', transferId: TRANSFER, identityKeyFile: keyFile },
      owner
    ).catch((err: Error) => err);

    expect(((await refused) as Error).message).toContain(`already belongs to ${IDENTITY}`);
    expect((await stateRow()).mode).toBe('recovered');
  });

  it('records a downtime from the fence the promotion wrote, not from one a case set by hand', async () => {
    // The end-to-end number this slice exists for: a real promotion writes `fence_closed_at`, and a real activation measures the outage from it.
    // Every other case in this file inserts the fence by hand, which is how the defect survived - the promotion wrote `completed_at` and nothing
    // wrote the fence, so a promoted transfer would have refused for missing isolation evidence and no downtime would ever have been recorded.
    await client.query('DELETE FROM installation_transfers WHERE id = $1', [TRANSFER]);
    await client.query(
      `INSERT INTO installation_transfers (id, from_installation, to_installation, certificate_thumbprint, state, backup_age_seconds, approved_at, approved_by)
       VALUES ($1, $2, $3, $4, 'approved', 600, now(), 'owner@activation.test')`,
      [TRANSFER, IDENTITY, THIS_COMPUTER, 'E'.repeat(64)]
    );

    const promoted = await owner.$transaction((tx) =>
      promote(tx, { transferId: TRANSFER, installation: THIS_COMPUTER, presentedThumbprint: 'E'.repeat(64) })
    );
    expect(promoted.kind).toBe('promoted');

    const activated = await activate(
      { operator: 'operator@activation.test', reason: 'moved to a new host', transferId: TRANSFER, identityKeyFile: keyFile },
      owner
    );

    if (activated.path !== 'move') throw new Error(`expected the move path, got ${activated.path}`);
    expect(activated.downtimeSeconds).not.toBeNull();
    expect(activated.downtimeSeconds).toBeGreaterThanOrEqual(0);
    expect(activated.downtimeSeconds).toBeLessThanOrEqual(60);
  });

  it('refuses a restore from another computer with no transfer, and says so', async () => {
    // The data belongs to another installation and the machine does not hold its key: a move, and a move needs a transfer.
    const activated = activate({ operator: 'operator@activation.test', reason: 'restored from the old machine', identityKeyFile: keyFile }, owner);
    await expect(activated).rejects.toThrow(/needs a transfer record/);
    expect((await stateRow()).mode).toBe('recovered');
  });

  it('activates on an attestation with no observed isolation, and records no downtime', async () => {
    // Completion is not isolation, so the record needs evidence; an operator's attestation is evidence of a different kind. The activation
    // lands, the attestation is stored as who/when/what, and `downtime_seconds` stays null - nobody observed the moment the old host stopped,
    // and a figure inferred from when the record completed would look measured and be assumed.
    await transfer('completed', null);

    const activated = await activate(
      {
        operator: 'operator@activation.test',
        reason: 'moved to a new host',
        transferId: TRANSFER,
        identityKeyFile: keyFile,
        attestedBy: 'operator@activation.test',
        attestation: 'old host powered off and its disk removed, ticket 4417',
      },
      owner
    );

    expect(activated.state.mode).toBe('live');
    if (activated.path !== 'move') throw new Error(`expected the move path, got ${activated.path}`);
    expect(activated.downtimeSeconds).toBeNull();
    const row = await client.query(
      `SELECT downtime_seconds, isolation_attested_by, isolation_attested_at, isolation_attestation FROM installation_transfers WHERE id = $1`,
      [TRANSFER]
    );
    expect(row.rows[0].downtime_seconds).toBeNull();
    expect(row.rows[0].isolation_attested_by).toBe('operator@activation.test');
    expect(row.rows[0].isolation_attested_at).not.toBeNull();
    expect(row.rows[0].isolation_attestation).toContain('ticket 4417');
  });

  it('refuses a completed record with no isolation evidence at all, and leaves the installation recovered', async () => {
    await transfer('completed', null);

    await expect(
      activate({ operator: 'operator@activation.test', reason: 'moved to a new host', transferId: TRANSFER, identityKeyFile: keyFile }, owner)
    ).rejects.toThrow(/no moment at which the old computer was isolated/);
    expect((await stateRow()).mode).toBe('recovered');
    expect((await stateRow()).downtime).toBeNull();
  });

  it('measures the downtime on the database clock, so a skewed application clock cannot move it', async () => {
    // `fence_closed_at` is written by the database when the promotion completes, so the difference has to be computed by the database too.
    // With the application's clock an hour ahead, an activation that subtracted two application instants would record ~3660 seconds, and the
    // CHECK that refuses a negative would turn a clock a few seconds behind into a refusal that has nothing to do with the clinic.
    await transfer('completed', 60);
    const realNow = Date.now();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask'] });
    jest.setSystemTime(new Date(realNow + 60 * 60 * 1000));
    try {
      const activated = await activate(
      { operator: 'operator@activation.test', reason: 'moved to a new host', transferId: TRANSFER, identityKeyFile: keyFile },
      owner
    );
      if (activated.path !== 'move') throw new Error(`expected the move path, got ${activated.path}`);
      expect(activated.downtimeSeconds).toBeGreaterThanOrEqual(55);
      expect(activated.downtimeSeconds).toBeLessThanOrEqual(120);
    } finally {
      jest.useRealTimers();
    }
  });

  it('records the downtime on the transfer, and keeps it apart from the backup age', async () => {
    // The fence closed a minute before the activation and the recovery point was four hours old, so the two promises have magnitudes an order
    // of magnitude apart. If the activation wrote both from one instant they would agree, and this case would fail.
    await transfer('completed', 60);

    const activated = await activate(
      { operator: 'operator@activation.test', reason: 'moved to a new host', transferId: TRANSFER, identityKeyFile: keyFile },
      owner
    );

    expect(activated.state.mode).toBe('live');
    if (activated.path !== 'move') throw new Error(`expected the move path, got ${activated.path}`);
    expect(activated.transferId).toBe(TRANSFER);
    expect(activated.downtimeSeconds).toBeGreaterThanOrEqual(55);
    expect(activated.downtimeSeconds).toBeLessThanOrEqual(90);
    expect(activated.backupAgeSeconds).toBe(4 * 60 * 60);

    const row = await stateRow();
    expect(row.mode).toBe('live');
    expect(row.downtime).toBeGreaterThanOrEqual(55);
    expect(row.downtime).toBeLessThanOrEqual(90);
  });
});
