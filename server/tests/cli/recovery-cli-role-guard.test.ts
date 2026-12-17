import { execFileSync } from 'child_process';
import path from 'path';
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
  afterAll(disconnectDb);

  it('refuses recovery-activate and recovery-arm on the application role, and changes nothing', async () => {
    const before = await mode();
    for (const script of ['recovery-activate.ts', 'recovery-arm.ts']) {
      const r = run(script, TEST_APP_DATABASE_URL, ['--operator', 'Dr. Sami', '--reason', 'role guard test']);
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
    const r = run('recovery-activate.ts', TEST_DATABASE_URL, ['--operator', 'Dr. Sami', '--reason', 'old machine retired']);
    expect(r.out).not.toContain('application role');
    expect(r.code).toBe(0);
    expect(await mode()).toBe('live');
    const rows = await prisma.$queryRaw<{ activated_by: string | null }[]>`SELECT activated_by FROM installation_states WHERE id = 'installation'`;
    expect(rows[0]?.activated_by).toBe('Dr. Sami');
  }, 120_000);
});
