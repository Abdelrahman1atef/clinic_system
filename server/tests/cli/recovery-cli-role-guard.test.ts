import { execFileSync } from 'child_process';
import path from 'path';
import { Client } from 'pg';
import { prisma, disconnectDb } from '../setup/db';
import { TEST_APP_DATABASE_URL, TEST_DATABASE_URL } from '../setup/env';

/**
 * T039-01 (079 WP-05): the two recovery CLIs refuse an application connection before they write anything.
 *
 * The rule is unit-tested in `tests/auth/recovery-state.test.ts`, but a rule nothing calls looks exactly like a rule that works - the shape of
 * the `.ps1` nothing invoked and the guard that ran nowhere. This spawns the real commands, the way an operator runs them, on the application
 * role's URL and on the owner's: the first must refuse with a message naming the connection to use and leave the state untouched, and the
 * second must get past the check and do the write.
 */
const CLI = path.resolve(__dirname, '../../src/cli');

/**
 * T132 slice 3: `recovery-activate` now cites the transfer that moved the clinic to this computer, so the owner run below needs a completed
 * one naming this installation. The fixture writes it on the owner connection - the table is owner-only, which is the same reason the CLI
 * refuses the application role before it reaches it.
 */
const TRANSFER = 'transfer-role-guard';
const IDENTITY = 'identity-role-guard';

/**
 * The identity row this file writes is put back afterwards. A suite that leaves an installation identity behind makes the next case in the
 * file run against a machine that already has one, and the failure then looks unrelated to its cause.
 */
let savedIdentity: { identifier: string; public_key: string } | null = null;

const fixture = async (): Promise<void> => {
  const client = new Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    const existing = await client.query(`SELECT identifier, public_key FROM installation_identities WHERE id = 'installation'`);
    savedIdentity = existing.rows[0] ?? null;
    await client.query(
      `INSERT INTO installation_identities (id, identifier, public_key, algorithm) VALUES ('installation', $1, 'test-key', 'ed25519')
       ON CONFLICT (id) DO UPDATE SET identifier = $1`,
      [IDENTITY]
    );
    await client.query('DELETE FROM installation_transfers WHERE id = $1', [TRANSFER]);
    await client.query(
      `INSERT INTO installation_transfers (id, from_installation, to_installation, certificate_thumbprint, state, backup_age_seconds, fence_closed_at, approved_at, approved_by)
       VALUES ($1, 'host-before', $2, $3, 'completed', 600, now() - interval '1 minute', now(), 'owner@role-guard.test')`,
      [TRANSFER, IDENTITY, 'F'.repeat(64)]
    );
  } finally {
    await client.end();
  }
};

const removeFixture = async (): Promise<void> => {
  const client = new Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    await client.query('DELETE FROM installation_transfers WHERE id = $1', [TRANSFER]);
    if (savedIdentity === null) {
      await client.query(`DELETE FROM installation_identities WHERE id = 'installation'`);
    } else {
      await client.query(`UPDATE installation_identities SET identifier = $1, public_key = $2 WHERE id = 'installation'`, [
        savedIdentity.identifier,
        savedIdentity.public_key,
      ]);
    }
  } finally {
    await client.end();
  }
};

const run = (script: string, url: string, args: string[]): { code: number; out: string } => {
  try {
    const stdout = execFileSync(process.execPath, [require.resolve('tsx/cli'), path.join(CLI, script), ...args], {
      cwd: path.resolve(__dirname, '../..'),
      env: { ...process.env, DATABASE_URL: url },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out: stdout };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failure.status ?? 1, out: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
};

const mode = async (): Promise<string> => {
  const rows = await prisma.$queryRaw<{ mode: string }[]>`SELECT mode::text AS mode FROM installation_states WHERE id = 'installation'`;
  return rows[0]?.mode ?? 'missing';
};

describe('the recovery CLIs refuse the application connection', () => {
  afterAll(async () => {
    await removeFixture();
    await disconnectDb();
  });

  it('refuses recovery-activate and recovery-arm on the application role, and changes nothing', async () => {
    const before = await mode();
    for (const script of ['recovery-activate.ts', 'recovery-arm.ts']) {
      const r = run(script, TEST_APP_DATABASE_URL, ['--operator', 'Dr. Sami', '--reason', 'role guard test', '--transfer', TRANSFER]);
      expect(r.code).toBe(1);
      expect(r.out).toContain(script.replace('.ts', ''));
      expect(r.out).toContain('clinic_app');
      expect(r.out).toContain('DATABASE_MIGRATION_URL');
    }
    expect(await mode()).toBe(before);
  }, 120_000);

  it('lets the owner connection through and performs the write', async () => {
    // Armed first, so `activate` has something to do: the owner run must get past the role check and land the activation.
    await prisma.$executeRawUnsafe(
      `INSERT INTO installation_states (id, mode, armed_at, session_epoch, operator, reason)
       VALUES ('installation', 'recovered', now(), now(), 'rehearsal', 'role guard test')
       ON CONFLICT (id) DO UPDATE SET mode = 'recovered', armed_at = now(), session_epoch = now(), operator = 'rehearsal', reason = 'role guard test'`,
    );
    await fixture();
    const r = run('recovery-activate.ts', TEST_DATABASE_URL, [
      '--operator', 'Dr. Sami', '--reason', 'old machine retired', '--transfer', TRANSFER,
    ]);
    expect(r.out).not.toContain('application role');
    expect(r.code).toBe(0);
    expect(await mode()).toBe('live');
    const rows = await prisma.$queryRaw<{ activated_by: string | null }[]>`SELECT activated_by FROM installation_states WHERE id = 'installation'`;
    expect(rows[0]?.activated_by).toBe('Dr. Sami');
  }, 120_000);
});
