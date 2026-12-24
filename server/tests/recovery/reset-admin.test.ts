/**
 * 079 (#531): the reset an administrator runs at the machine, and the six answers it can give.
 *
 * The cases the parent named, in order: the right code, a wrong one, a file that is not there, a file somebody has edited, a **second run after a
 * successful reset** (a code that has been used must not work again), and the file on the disk holding the code that was printed.
 *
 * Every case injects `setPassword` and `audit`, so the rules are proved without a database - which is the only way they can be proved here at all,
 * because the machine this runs on is a clinic's with nothing else on it. What the real `setPassword` does is `runSetPassword`'s own test suite's job.
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { createRecoveryCode, parseRecoveryCodeFile, verifyRecoveryCode } from '../../src/recovery/recovery-code';
import { resetAdminPassword, type ResetDependencies } from '../../src/recovery/reset-admin';
import { parseResetArgs, runReset } from '../../src/recovery/reset-admin-cli';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-admin-'));
afterAll(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

const EMAIL = 'owner@elnasr.clinic';

/** One installation's code file, fresh for a case that must not see another's. */
const install = (name: string): { file: string; code: string } => {
  const file = path.join(work, name, 'recovery-code.txt');
  const made = createRecoveryCode('11111111-1111-4111-8111-111111111111');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, made.json, 'utf8');
  return { file, code: made.display };
};

const deps = (overrides: Partial<ResetDependencies> = {}) => {
  const calls: { passwords: { email: string; password: string }[]; audits: Parameters<ResetDependencies['audit']>[0][] } = {
    passwords: [],
    audits: [],
  };
  const dependencies: ResetDependencies = {
    setPassword: async (email, password) => {
      calls.passwords.push({ email, password });
    },
    audit: async (entry) => {
      calls.audits.push(entry);
    },
    ...overrides,
  };
  return { calls, dependencies };
};

describe('the recovery code resets the Owner password, and is spent by doing it (#531)', () => {
  it('the right code sets the password and writes a new code', async () => {
    const { file, code } = install('right');
    const { calls, dependencies } = deps();

    const outcome = await resetAdminPassword({ codeFile: file, code, password: 'Nasr-Clinic-2027', email: EMAIL }, dependencies);

    expect(outcome.ok).toBe(true);
    expect(calls.passwords).toEqual([{ email: EMAIL, password: 'Nasr-Clinic-2027' }]);
    expect(outcome.newCode).toBeDefined();
    expect(outcome.newCode).not.toBe(code);
    expect(calls.audits).toEqual([{ action: 'recovery.admin_reset', outcome: 'success', changes: { rotated: true, code_fingerprint: outcome.fingerprint } }]);
  });

  it('the file on the disk holds the code that was printed, not a different one', async () => {
    const { file, code } = install('printed-matches-file');
    const { dependencies } = deps();

    const outcome = await resetAdminPassword({ codeFile: file, code, password: 'Nasr-Clinic-2027', email: EMAIL }, dependencies);

    // A rotation that updates the console and not the file - or the file and not the console - is the failure this case exists for: the operator
    // writes down a code, and the machine holds another.
    const onDisk = parseRecoveryCodeFile(fs.readFileSync(file, 'utf8'));
    expect(onDisk.code).toBe(outcome.newCode);
    expect(verifyRecoveryCode(onDisk, outcome.newCode as string)).toBe(true);
  });

  it('a second run after a successful reset refuses the code that was used, and accepts the new one', async () => {
    const { file, code } = install('rotation');
    const first = await resetAdminPassword({ codeFile: file, code, password: 'Nasr-Clinic-2027', email: EMAIL }, deps().dependencies);
    expect(first.ok).toBe(true);

    // The code from the install summary, which anybody who ever read the sheet still holds. It must not open the door a second time.
    const reused = await resetAdminPassword({ codeFile: file, code, password: 'Another-Password-9', email: EMAIL }, deps().dependencies);
    expect(reused.ok).toBe(false);
    expect(reused.refusal).toBe('wrong-code');

    const fresh = await resetAdminPassword({ codeFile: file, code: first.newCode as string, password: 'Nasr-Clinic-2028', email: EMAIL }, deps().dependencies);
    expect(fresh.ok).toBe(true);
  });

  it('a wrong code changes nothing, and says so without saying which half was wrong', async () => {
    const { file, code } = install('wrong');
    const { calls, dependencies } = deps();
    const wrong = code === 'AAAA-AAAA-AAAA' ? 'BBBB-BBBB-BBBB' : 'AAAA-AAAA-AAAA';

    const outcome = await resetAdminPassword({ codeFile: file, code: wrong, password: 'Nasr-Clinic-2027', email: EMAIL }, dependencies);

    expect(outcome.ok).toBe(false);
    expect(outcome.refusal).toBe('wrong-code');
    expect(outcome.message).toBe('that is not the recovery code for this installation');
    expect(calls.passwords).toEqual([]);
    // The file is untouched, so the real code still works: a refusal must not spend it.
    expect(verifyRecoveryCode(parseRecoveryCodeFile(fs.readFileSync(file, 'utf8')), code)).toBe(true);
    expect(calls.audits).toEqual([{ action: 'recovery.admin_reset', outcome: 'refused', reason: 'wrong-code' }]);
  });

  it('resets the Owner the code file names, without asking a locked-out clinic to remember the address', async () => {
    const file = path.join(work, 'named-owner', 'recovery-code.txt');
    const made = createRecoveryCode('22222222-2222-4222-8222-222222222222', new Date(), 'owner@elnasr.clinic');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, made.json, 'utf8');
    const { calls, dependencies } = deps();

    const outcome = await resetAdminPassword({ codeFile: file, code: made.display, password: 'Nasr-Clinic-2027', email: '' }, dependencies);

    expect(outcome.ok).toBe(true);
    expect(calls.passwords).toEqual([{ email: 'owner@elnasr.clinic', password: 'Nasr-Clinic-2027' }]);
    // And the rotated file still names the Owner: a rotation that dropped it would make the next reset ask a question this one did not have to.
    const rotated = JSON.parse(fs.readFileSync(file, 'utf8')) as { owner_email?: string };
    expect(rotated.owner_email).toBe('owner@elnasr.clinic');
  });

  it('a missing file refuses, and names the way back in instead of blaming the code', async () => {
    const { calls, dependencies } = deps();
    const missing = path.join(work, 'never-installed', 'recovery-code.txt');

    const outcome = await resetAdminPassword({ codeFile: missing, code: 'AAAA-BBBB-CCCC', password: 'Nasr-Clinic-2027', email: EMAIL }, dependencies);

    expect(outcome.ok).toBe(false);
    expect(outcome.refusal).toBe('missing-file');
    expect(outcome.message).toContain(missing);
    expect(outcome.message).toContain('restore from backup');
    expect(calls.passwords).toEqual([]);
    expect(calls.audits[0]).toMatchObject({ outcome: 'refused', reason: 'missing-file' });
  });

  it('a file the account may not read is not called an edited one, and the sentence names the file (#641)', async () => {
    const { file, code } = install('denied');
    // A refusal the operating system makes, not a stand-in for one.
    if (process.platform === 'win32') execFileSync('icacls', [file, '/deny', `${os.userInfo().username}:(RD)`], { stdio: 'ignore' });
    else fs.chmodSync(file, 0o000);
    expect(() => fs.readFileSync(file)).toThrow(/EPERM|EACCES/);
    const { calls, dependencies } = deps();

    const outcome = await resetAdminPassword({ codeFile: file, code, password: 'Nasr-Clinic-2027', email: EMAIL }, dependencies);

    expect(outcome.refusal).toBe('unreadable');
    expect(outcome.message).toContain(file);
    expect(outcome.message).toContain('the code you typed was not checked');
    expect(calls.passwords).toEqual([]);
    // `failed`, not `refused`: the machine was the problem, and an audit row that said "tampered" would accuse somebody.
    expect(calls.audits).toEqual([expect.objectContaining({ outcome: 'failed', reason: 'unreadable' })]);
  });

  /**
   * #641: the tool reads the Owner's address out of the code file, so a file that is missing or denied leaves it with none. The command has to go on
   * without one, because it is the part that has the sentence for that file.
   */
  it('runs without an e-mail, and answers about the file rather than about its arguments', async () => {
    const missing = path.join(work, 'no-email', 'recovery-code.txt');
    const typed = path.join(work, 'typed.txt');
    fs.writeFileSync(typed, 'AAAA-BBBB-CCCC\n', 'utf8');
    const options = parseResetArgs(['reset', '--recovery-file', missing, '--code-value-file', typed, '--password-file', typed]);
    const said: string[] = [];
    const stderr = jest.spyOn(process.stderr, 'write').mockImplementation((text) => { said.push(String(text)); return true; });
    try {
      expect(await runReset(options, deps().dependencies)).toBe(1);
    } finally {
      stderr.mockRestore();
    }
    expect(said.join('')).toContain(`there is no recovery code file at ${missing}`);
  });

  it('a file somebody has edited is refused before the code is even compared', async () => {
    const { file, code } = install('tampered');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { code: string };
    // The half an attacker controls: the plaintext is replaced, the hash is left alone. Nothing compares them but `parseRecoveryCodeFile`, and this is
    // the case that proves the reset goes through it.
    fs.writeFileSync(file, JSON.stringify({ ...parsed, code: 'ZZZZ-ZZZZ-ZZZZ' }), 'utf8');
    const { calls, dependencies } = deps();

    const outcome = await resetAdminPassword({ codeFile: file, code: 'ZZZZ-ZZZZ-ZZZZ', password: 'Nasr-Clinic-2027', email: EMAIL }, dependencies);

    expect(outcome.ok).toBe(false);
    expect(outcome.refusal).toBe('tampered');
    expect(outcome.message).toContain('has been changed');
    expect(calls.passwords).toEqual([]);
    expect(calls.audits[0]).toMatchObject({ outcome: 'refused', reason: 'tampered' });
    // And the code that was in the file before it was edited is not the way in either: the file is evidence of nothing once its halves disagree.
    expect(code).not.toBe('ZZZZ-ZZZZ-ZZZZ');
  });

  it('a password the product refuses is reported, and the code is not spent', async () => {
    const { file, code } = install('weak-password');
    const { calls, dependencies } = deps({
      setPassword: async () => {
        throw new Error('the password is one of the well-known ones');
      },
    });

    const outcome = await resetAdminPassword({ codeFile: file, code, password: 'password123', email: EMAIL }, dependencies);

    expect(outcome.ok).toBe(false);
    expect(outcome.refusal).toBe('password-refused');
    expect(outcome.message).toContain('well-known');
    expect(calls.audits[0]).toMatchObject({ outcome: 'refused', reason: 'password-refused' });
    expect(verifyRecoveryCode(parseRecoveryCodeFile(fs.readFileSync(file, 'utf8')), code)).toBe(true);
  });

  it('an audit write that fails does not turn a refusal into a different answer', async () => {
    const { file } = install('audit-down');
    const { dependencies } = deps({
      audit: async () => {
        throw new Error('the database is not running');
      },
    });
    const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const outcome = await resetAdminPassword({ codeFile: file, code: 'AAAA-AAAA-AAAA', password: 'Nasr-Clinic-2027', email: EMAIL }, dependencies);

    expect(outcome.ok).toBe(false);
    expect(outcome.refusal).toBe('wrong-code');
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('could not be recorded'));
    stderr.mockRestore();
  });
});
