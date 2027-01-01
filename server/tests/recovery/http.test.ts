/**
 * 079 (#531): the reset a clinic does from the sign-in screen of its own machine, with the installation's recovery code.
 *
 * The defect this file pins: on a local installation the *forgot password* screen offered the hosted flow - a one-time link e-mailed to the account -
 * on a machine whose mail provider is `none` and which may have no internet at all. The way back in that the product already has is the recovery code
 * the installer prints and writes to `Configuration\recovery-code.txt`; this is that code, reached from the screen instead of only from a Start-menu
 * shortcut.
 *
 * The cases, and why each is here rather than in the CLI's own suite (`tests/recovery/reset-admin.test.ts`, which owns the rules):
 *
 *   - the right code resets the password, rotates the code and audits the success;
 *   - a wrong code is a wrong code, changes nothing, and is audited as a refusal;
 *   - **the code that was used does not work afterwards** - the rotation is the whole reason a printed code can be reused safely;
 *   - a missing file is its own answer (a restore from backup is then the way back), not a wrong code;
 *   - **the hosted build refuses the route** and touches nothing: its e-mail flow is the way back there and stays as it is;
 *   - **nothing on this path reaches out.** The point of the feature is a clinic with the cable out, so the case takes away the network - `net`,
 *     `dns`, `http`, `https` and `fetch` all throw - and the reset still completes. A later change that phones home fails here rather than in a
 *     clinic;
 *   - a password the product refuses comes back as a refusal the screen can show.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';

import { createRecoveryCode, parseRecoveryCodeFile, verifyRecoveryCode } from '../../src/recovery/recovery-code';
import type { ResetDependencies } from '../../src/recovery/reset-admin';
import { assertLocalProfile, resetWithRecoveryCode } from '../../src/recovery/http';
import { isAppError } from '../../src/shared/errors';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-http-'));
afterAll(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

const OWNER = 'owner@elnasr.clinic';

/** One installation's code file, fresh for a case that must not see another's. */
const install = (name: string): { file: string; code: string } => {
  const file = path.join(work, name, 'recovery-code.txt');
  const made = createRecoveryCode('22222222-2222-4222-8222-222222222222', new Date('2027-01-01T00:00:00Z'), OWNER);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, made.json, 'utf8');
  return { file, code: made.display };
};

/** What the route would have done, recorded instead of done: there is no database on a machine running this case. */
const deps = (overrides: Partial<ResetDependencies> = {}) => {
  const calls: { passwords: { email: string; password: string }[]; audits: Parameters<ResetDependencies['audit']>[0][] } = { passwords: [], audits: [] };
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

const refusalOf = async (run: Promise<unknown>): Promise<{ status: number; key: string; details: unknown }> => {
  try {
    await run;
  } catch (error) {
    if (!isAppError(error)) throw error;
    return { status: error.status, key: error.messageKey, details: error.details };
  }
  throw new Error('the reset was expected to be refused, and it was not');
};

describe('the recovery-code reset on a clinic\'s own machine (079 #531)', () => {
  it('resets the Owner\'s password with the right code, rotates the code and audits the success', async () => {
    const { file, code } = install('success');
    const { calls, dependencies } = deps();

    const result = await resetWithRecoveryCode({ code, password: 'Strong123', codeFile: file }, dependencies, 'local');

    expect(calls.passwords).toEqual([{ email: OWNER, password: 'Strong123' }]);
    expect(result.email).toBe(OWNER);
    expect(result.code_file).toBe(file);
    // The new code is what the screen shows, and it is the one on the disk: a code shown to the person that the file does not hold is a code they
    // write down and then cannot use.
    expect(result.new_code).not.toBe(code);
    const onDisk = parseRecoveryCodeFile(fs.readFileSync(file, 'utf8'));
    expect(verifyRecoveryCode(onDisk, result.new_code)).toBe(true);
    expect(calls.audits).toEqual([expect.objectContaining({ action: 'recovery.admin_reset', outcome: 'success', changes: expect.objectContaining({ rotated: true }) })]);
  });

  it('refuses a wrong code, changes nothing, and records the refusal', async () => {
    const { file } = install('wrong');
    const before = fs.readFileSync(file, 'utf8');
    const { calls, dependencies } = deps();

    const refusal = await refusalOf(resetWithRecoveryCode({ code: 'AAAA-BBBB-CCCC', password: 'Strong123', codeFile: file }, dependencies, 'local'));

    expect(refusal.status).toBe(400);
    expect(refusal.key).toBe('errors.recovery_code_wrong');
    expect(calls.passwords).toEqual([]);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(calls.audits).toEqual([expect.objectContaining({ outcome: 'refused', reason: 'wrong-code' })]);
  });

  it('does not accept the code that was already used, once the reset rotated it', async () => {
    const { file, code } = install('rotated');
    const { dependencies } = deps();
    await resetWithRecoveryCode({ code, password: 'Strong123', codeFile: file }, dependencies, 'local');

    const second = deps();
    const refusal = await refusalOf(resetWithRecoveryCode({ code, password: 'Strong456', codeFile: file }, second.dependencies, 'local'));

    expect(refusal.key).toBe('errors.recovery_code_wrong');
    expect(second.calls.passwords).toEqual([]);
  });

  it('answers a missing code file as a missing file, not as a wrong code', async () => {
    const { dependencies } = deps();
    const refusal = await refusalOf(
      resetWithRecoveryCode({ code: 'AAAA-BBBB-CCCC', password: 'Strong123', codeFile: path.join(work, 'nothing-here.txt') }, dependencies, 'local'),
    );
    expect(refusal.status).toBe(400);
    expect(refusal.key).toBe('errors.recovery_code_missing');
  });

  it('refuses the whole route on the hosted build, and touches neither the file nor the account', async () => {
    const { file, code } = install('hosted');
    const before = fs.readFileSync(file, 'utf8');
    const { calls, dependencies } = deps();

    const refusal = await refusalOf(resetWithRecoveryCode({ code, password: 'Strong123', codeFile: file }, dependencies, 'hosted'));

    expect(refusal.status).toBe(404);
    expect(refusal.key).toBe('errors.not_in_this_profile');
    expect(refusal.details).toEqual(expect.objectContaining({ profile: 'hosted' }));
    expect(calls.passwords).toEqual([]);
    expect(calls.audits).toEqual([]);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  it('completes with the network taken away - nothing on this path reaches out', async () => {
    const { file, code } = install('offline');
    const { calls, dependencies } = deps();
    const saved = {
      connect: net.Socket.prototype.connect,
      lookup: dns.lookup,
      request: http.request,
      secureRequest: https.request,
      fetch: globalThis.fetch,
    };
    const refuse = (): never => {
      throw new Error('the reset reached for the network');
    };
    net.Socket.prototype.connect = refuse as unknown as typeof net.Socket.prototype.connect;
    dns.lookup = refuse as unknown as typeof dns.lookup;
    http.request = refuse as unknown as typeof http.request;
    https.request = refuse as unknown as typeof https.request;
    globalThis.fetch = refuse as unknown as typeof globalThis.fetch;
    try {
      const result = await resetWithRecoveryCode({ code, password: 'Strong123', codeFile: file }, dependencies, 'local');
      expect(result.new_code).not.toBe('');
      expect(calls.passwords).toEqual([{ email: OWNER, password: 'Strong123' }]);
    } finally {
      net.Socket.prototype.connect = saved.connect;
      dns.lookup = saved.lookup;
      http.request = saved.request;
      https.request = saved.secureRequest;
      globalThis.fetch = saved.fetch;
    }
  });

  it('reports a password the product refuses as a refusal the screen can show', async () => {
    const { file, code } = install('weak');
    const { dependencies } = deps({
      setPassword: async () => {
        throw new Error('the password must be at least 8 characters with upper, lower and a digit');
      },
    });
    const refusal = await refusalOf(resetWithRecoveryCode({ code, password: 'short', codeFile: file }, dependencies, 'local'));
    expect(refusal.status).toBe(400);
    expect(refusal.key).toBe('errors.recovery_password_refused');
    expect(refusal.details).toEqual(expect.objectContaining({ message: expect.stringContaining('at least 8 characters') }));
  });
});

describe('the route guard names the profile and the reason (079 #531)', () => {
  it('lets a local installation through', () => {
    expect(() => assertLocalProfile('/api/v1/auth/recovery-code', 'local')).not.toThrow();
  });

  it('refuses a hosted one with 404 and says which route and which profile', () => {
    try {
      assertLocalProfile('/api/v1/auth/recovery-code', 'hosted');
      throw new Error('a hosted installation was allowed to reset with a recovery code');
    } catch (error) {
      expect(isAppError(error)).toBe(true);
      if (!isAppError(error)) return;
      expect(error.status).toBe(404);
      expect(error.details).toEqual(expect.objectContaining({ route: '/api/v1/auth/recovery-code', profile: 'hosted' }));
    }
  });
});
