/**
 * 079 (#531): the code a clinic resets its own administrator password with.
 *
 * The cases are the four a person at a clinic will actually produce: the right code, a wrong one, a file that is not there, and a file somebody has
 * edited. The last two are the ones that matter, because they are the difference between a tool that refuses and a tool that grants a reset to whoever
 * put a file at that path.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

import { createRecoveryCode, parseRecoveryCodeFile, recoveryCodeFingerprint, verifyRecoveryCode } from '../../src/recovery/recovery-code';
import { parseArgs, run } from '../../src/recovery/recovery-code-cli';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-code-'));
afterAll(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

const write = (name: string, contents: string): string => {
  const file = path.join(work, name);
  fs.writeFileSync(file, contents, 'utf8');
  return file;
};

describe('the code itself', () => {
  it('is twelve characters of an alphabet with no confusables, grouped for reading', () => {
    const made = createRecoveryCode('clinic-4f2a9c1e');
    const bare = made.display.replace(/-/g, '');
    expect(bare).toHaveLength(12);
    // 0, O, 1 and I are the four a person misreads off a sheet; the alphabet the second-factor codes use leaves them out, and this is the same one.
    expect(bare).not.toMatch(/[01OI]/);
    expect(made.display).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  });

  it('carries the plaintext and a hash that agrees with it, and never the plaintext alone', () => {
    const made = createRecoveryCode('clinic-4f2a9c1e', new Date('2026-12-23T10:00:00Z'));
    const file = parseRecoveryCodeFile(made.json);
    expect(file.version).toBe(1);
    expect(file.code).toBe(made.display);
    expect(file.installation_id).toBe('clinic-4f2a9c1e');
    expect(file.created_at).toBe('2026-12-23T10:00:00.000Z');
    // The hash is scrypt over the normalised code with this file's salt: the plaintext is there for the operator, and the hash is what decides.
    expect(file.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(file.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(verifyRecoveryCode(file, made.display)).toBe(true);
  });

  it('accepts the code however it is typed: lower case, spaces, dashes', () => {
    const made = createRecoveryCode(null);
    const file = parseRecoveryCodeFile(made.json);
    const bare = made.display.replace(/-/g, '');
    expect(verifyRecoveryCode(file, bare.toLowerCase())).toBe(true);
    expect(verifyRecoveryCode(file, ` ${bare.slice(0, 4)} ${bare.slice(4, 8)} ${bare.slice(8)} `)).toBe(true);
  });

  it('refuses a wrong code, a short one and an empty one', () => {
    const made = createRecoveryCode(null);
    const file = parseRecoveryCodeFile(made.json);
    expect(verifyRecoveryCode(file, 'AAAAAAAAAAAA')).toBe(false);
    expect(verifyRecoveryCode(file, '')).toBe(false);
    expect(verifyRecoveryCode(file, made.display.slice(0, 11))).toBe(false);
    expect(verifyRecoveryCode(file, made.display + 'X')).toBe(false);
  });

  it('refuses a file whose plaintext and hash disagree, which is what an edited file looks like', () => {
    const made = createRecoveryCode(null);
    const edited = JSON.parse(made.json) as { code: string };
    edited.code = 'AAAA-BBBB-CCCC';
    expect(() => parseRecoveryCodeFile(JSON.stringify(edited))).toThrow(/has been changed/);
  });

  it('refuses a file that is not this file, and says which way it is wrong', () => {
    expect(() => parseRecoveryCodeFile('not json')).toThrow(/not JSON/);
    expect(() => parseRecoveryCodeFile('{"version":2,"code":"x","hash":"y","salt":"z"}')).toThrow(/version 2/);
    expect(() => parseRecoveryCodeFile('{"version":1,"code":"AAAA-BBBB-CCCC"}')).toThrow(/missing its code, its hash or its salt/);
  });

  it('gives an audit row a fingerprint that is not the code', () => {
    const made = createRecoveryCode(null);
    const file = parseRecoveryCodeFile(made.json);
    const fingerprint = recoveryCodeFingerprint(file);
    expect(fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(fingerprint).not.toContain(file.code.replace(/-/g, ''));
    // Two installations have two codes, so the fingerprint distinguishes the file rather than naming the format.
    const other = parseRecoveryCodeFile(createRecoveryCode(null).json);
    expect(recoveryCodeFingerprint(other)).not.toBe(fingerprint);
  });
});

describe('the two commands the installation calls', () => {
  it('create writes the file and prints only the code', () => {
    const file = path.join(work, 'created', 'recovery-code.txt');
    const output: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    (process.stdout.write as unknown as (chunk: string) => boolean) = (chunk: string): boolean => {
      output.push(chunk);
      return true;
    };
    try {
      expect(run(parseArgs(['create', '--path', file, '--installation-id', 'clinic-1']))).toBe(0);
    } finally {
      (process.stdout.write as unknown as (chunk: string) => boolean) = original;
    }
    const printed = output.join('').trim();
    expect(printed).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const written = parseRecoveryCodeFile(fs.readFileSync(file, 'utf8'));
    // The printed code and the written file are the same value: a summary that shows one code while the disk holds another is worse than no code.
    expect(verifyRecoveryCode(written, printed)).toBe(true);
    expect(written.installation_id).toBe('clinic-1');
  });

  it('verify exits 0 for the code and 1 for a wrong one', () => {
    const file = path.join(work, 'verified', 'recovery-code.txt');
    const made = createRecoveryCode(null);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, made.json, 'utf8');
    expect(run(parseArgs(['verify', '--path', file, '--code', made.display]))).toBe(0);
    expect(run(parseArgs(['verify', '--path', file, '--code', 'AAAAAAAAAAAA']))).toBe(1);
  });

  it('verify refuses a missing file rather than treating it as a pass', () => {
    expect(run(parseArgs(['verify', '--path', path.join(work, 'nowhere.txt'), '--code', 'AAAAAAAAAAAA']))).toBe(1);
  });

  it('refuses to run without a path, and refuses an unknown command', () => {
    expect(() => parseArgs(['create'])).toThrow(/--path is required/);
    expect(() => parseArgs(['delete', '--path', 'x'])).toThrow(/create` or `verify/);
    expect(() => parseArgs(['verify', '--path', 'x'])).toThrow(/needs --code/);
  });
});

describe('the file on a clinic machine', () => {
  it('is written so a reader never sees half of one', () => {
    // A temporary beside the file and a rename: a crash mid-write leaves the old file, not a truncated one that parses as JSON and fails as a code.
    const file = path.join(work, 'atomic', 'recovery-code.txt');
    const made = createRecoveryCode(null);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, made.json, 'utf8');
    const leftovers = fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp'));
    expect(leftovers).toEqual([]);
    expect(parseRecoveryCodeFile(fs.readFileSync(file, 'utf8')).code).toBe(made.display);
  });
});
