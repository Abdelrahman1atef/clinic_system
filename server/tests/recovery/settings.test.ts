/**
 * The settings document: one fact, one authority.
 *
 * The tests that matter are the precedence ones. A document that exists and cannot be read must not fall back to `.env`, because a fallback is a second
 * destination that nobody chose - and the whole reason this file exists is that "which disk do the backups go to" has to have exactly one answer.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { resolveConfig, type RecoveryConfig } from '../../src/recovery/config';
import { parseSettings, readSettings, resolveSettings, seedSettings, settingsPath, withTarget, writeSettings } from '../../src/recovery/settings';

let root = '';
let dataRoot = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-settings-'));
  dataRoot = path.join(root, 'data');
  fs.mkdirSync(dataRoot, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const config = (over: Record<string, string> = {}): RecoveryConfig =>
  resolveConfig({
    env: {
      BACKUP_TARGET_DIR: 'D:/clinic-backup',
      BACKUP_AGE_RECIPIENT: 'age1example',
      STORAGE_DRIVER: 'local',
      ...over,
    },
    bundleRoot: path.join(root, 'bundle'),
    installRoot: path.join(root, 'install'),
    dataRoot,
    bashExe: 'bash',
    nodeExe: 'node',
    pgBinDir: path.join(root, 'pg'),
    hostBinDir: path.join(root, 'bin'),
  });

const file = (): string => settingsPath(config().recoveryDir);

describe('the document', () => {
  it('is written under the service\'s own directory, not next to the .env', () => {
    expect(file()).toBe(path.join(dataRoot, 'Recovery', 'config.json'));
    expect(file().startsWith(path.join(dataRoot, 'Configuration'))).toBe(false);
  });

  it('round-trips through a temporary file, so a reader never sees half a document', () => {
    const settings = {
      version: 1 as const,
      target: 'D:/clinic-backup',
      seeded_from: 'request' as const,
      updated_at: '2026-12-23T10:00:00.000Z',
      updated_by: 'Dr. Sami',
      same_device: false,
    };
    writeSettings(file(), settings);
    expect(readSettings(file()).settings).toEqual(settings);
    // No temporary file left behind: the rename is what publishes it.
    expect(fs.readdirSync(path.dirname(file())).filter((name) => name.includes('.tmp'))).toEqual([]);
  });

  it('is refused when it says a version this service does not know', () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify({ version: 2, target: 'D:/x', updated_at: '2026-12-23T10:00:00.000Z' }));
    const read = readSettings(file());
    expect(read.readable).toBe(false);
    expect(read.error).toContain('not a version 1');
  });

  it('is refused when the target is not a value', () => {
    expect(parseSettings({ version: 1, target: 42, updated_at: '2026-12-23T10:00:00.000Z' })).toBeNull();
    expect(parseSettings({ version: 1, target: '', updated_at: '2026-12-23T10:00:00.000Z' })).toBeNull();
    expect(parseSettings({ version: 1, target: null, updated_at: '2026-12-23T10:00:00.000Z' })).not.toBeNull();
  });

  it('is refused when it carries no usable date, because "when did this change" is half of what it is for', () => {
    expect(parseSettings({ version: 1, target: 'D:/x', updated_at: 'not a date' })).toBeNull();
    expect(parseSettings({ version: 1, target: 'D:/x' })).toBeNull();
  });
});

describe('seeding, and the precedence that follows it', () => {
  it('seeds from the installation\'s .env exactly once, and never writes .env', () => {
    const envFile = path.join(dataRoot, 'Configuration', '.env');
    fs.mkdirSync(path.dirname(envFile), { recursive: true });
    fs.writeFileSync(envFile, 'BACKUP_TARGET_DIR=D:/clinic-backup\n');
    const before = fs.readFileSync(envFile, 'utf8');

    const seeded = seedSettings(file(), config().targetWindowsPath, new Date('2026-12-23T10:00:00Z'));
    expect(seeded.target).toBe('D:/clinic-backup');
    expect(seeded.seeded_from).toBe('BACKUP_TARGET_DIR');
    expect(fs.readFileSync(envFile, 'utf8')).toBe(before);
  });

  it('leaves no document on a machine that has no destination, and does not freeze the fallback', () => {
    // The Windows lane's no-destination case: a clinic that never chose a backup destination must not have a settings document on disk that nobody
    // selected. Nothing is written, and the resolution says so instead of claiming a document.
    const resolved = resolveSettings({ config: config({ BACKUP_TARGET_DIR: '' }), settingsFile: file(), now: new Date('2026-12-23T10:00:00Z') });
    expect(resolved.config.targetWindowsPath).toBeNull();
    expect(resolved.applied).toEqual({ path: null, source: 'none', updated_at: null, error: null, same_device: false });
    expect(fs.existsSync(file())).toBe(false);
    // And because no document was written, `.env` is still the fallback: a destination the installation carries later seeds the document then, which is
    // the opposite of the empty document this test refuses - that one would have been the authority from its first byte and ignored this value.
    const later = resolveSettings({ config: config({ BACKUP_TARGET_DIR: 'E:/clinic-backup' }), settingsFile: file(), now: new Date('2026-12-23T11:00:00Z') });
    expect(later.config.targetWindowsPath).toBe('E:/clinic-backup');
    expect(later.applied.source).toBe('config.json');
    expect(readSettings(file()).missing).toBe(false);
  });

  it('uses the document once it exists, whatever .env says', () => {
    writeSettings(file(), {
      version: 1,
      target: 'E:/other-disk',
      seeded_from: 'request',
      updated_at: '2026-12-23T10:00:00.000Z',
      updated_by: 'Dr. Sami',
      same_device: false,
    });
    const resolved = resolveSettings({ config: config({ BACKUP_TARGET_DIR: 'D:/clinic-backup' }), settingsFile: file(), now: new Date('2026-12-23T11:00:00Z') });
    expect(resolved.config.targetWindowsPath).toBe('E:/other-disk');
    expect(resolved.config.targetBashPath).toBe('/e/other-disk');
    expect(resolved.applied).toEqual({ path: 'E:/other-disk', source: 'config.json', updated_at: '2026-12-23T10:00:00.000Z', error: null, same_device: false });
  });

  it('reports not configured, rather than falling back to .env, when the document cannot be read', () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), '{ not json');
    const resolved = resolveSettings({ config: config({ BACKUP_TARGET_DIR: 'D:/clinic-backup' }), settingsFile: file(), now: new Date('2026-12-23T11:00:00Z') });
    // The value in .env is deliberately ignored: using it here is how a machine ends up backing up to the disk nobody chose.
    expect(resolved.config.targetWindowsPath).toBeNull();
    expect(resolved.applied.source).toBe('none');
    expect(resolved.applied.error).toContain('could not be parsed');
  });

  it('seeds on the first resolution and keeps that value on the second', () => {
    const first = resolveSettings({ config: config({ BACKUP_TARGET_DIR: 'D:/first' }), settingsFile: file(), now: new Date('2026-12-23T10:00:00Z') });
    const second = resolveSettings({ config: config({ BACKUP_TARGET_DIR: 'D:/second' }), settingsFile: file(), now: new Date('2026-12-23T11:00:00Z') });
    expect(first.config.targetWindowsPath).toBe('D:/first');
    expect(second.config.targetWindowsPath).toBe('D:/first');
  });

  it('carries the installer\'s acknowledgement of a copy on the data\'s own disk, and only for the value it was given with', () => {
    // #749: the setup writes `BACKUP_TARGET_SAME_DEVICE=1` only after its operator ticked the sentence about what such a copy survives. The seed is
    // the one moment `.env` decides anything, so it is the only place this can be read from.
    const acknowledged = resolveSettings({
      config: config({ BACKUP_TARGET_DIR: 'C:/ProgramData/Kelancare/Backups', BACKUP_TARGET_SAME_DEVICE: '1', BACKUP_TARGET_SAME_DEVICE_PATH: 'C:/ProgramData/Kelancare/Backups' }),
      settingsFile: file(),
      now: new Date('2026-12-23T10:00:00Z'),
    });
    expect(acknowledged.applied.same_device).toBe(true);
    expect(acknowledged.settings?.same_device).toBe(true);
  });

  it('reads any other value of the acknowledgement as no, including absent and 0', () => {
    for (const value of [undefined, '', '0', 'yes', 'true']) {
      fs.rmSync(path.dirname(file()), { recursive: true, force: true });
      const resolved = resolveSettings({
        config: config({ BACKUP_TARGET_DIR: 'C:/ProgramData/Kelancare/Backups', ...(value === undefined ? {} : { BACKUP_TARGET_SAME_DEVICE: value }) }),
        settingsFile: file(),
        now: new Date('2026-12-23T10:00:00Z'),
      });
      expect(resolved.applied.same_device).toBe(false);
    }
  });

  it('reads a document written before the field existed as not acknowledged, rather than inventing a warning', () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify({ version: 1, target: 'E:/other-disk', seeded_from: 'request', updated_at: '2026-12-23T10:00:00.000Z', updated_by: null }));
    const resolved = resolveSettings({ config: config(), settingsFile: file(), now: new Date('2026-12-23T11:00:00Z') });
    expect(resolved.config.targetWindowsPath).toBe('E:/other-disk');
    expect(resolved.applied.same_device).toBe(false);
  });

  it('leaves a demo installation with no destination without a document, which is a state and not an error', () => {
    // This case used to expect `source: 'config.json'`, because the seed wrote a document holding a null target. It was a state and not an error then,
    // and it still is - but the document is not a note: its existence is what makes it the authority and stops `.env` being consulted, so writing one
    // for a machine that chose nothing freezes a decision nobody made, and puts a settings file on a clinic's disk that nobody selected. The Windows
    // lane's no-destination case asserts the file is not there, and it is right. Nothing is written; the resolution says so.
    const resolved = resolveSettings({ config: config({ BACKUP_TARGET_DIR: '' }), settingsFile: file(), now: new Date('2026-12-23T10:00:00Z') });
    expect(resolved.config.targetWindowsPath).toBeNull();
    expect(resolved.applied.source).toBe('none');
    expect(resolved.applied.error).toBeNull();
    expect(fs.existsSync(file())).toBe(false);
  });
});

describe('withTarget', () => {
  it('refuses a relative path, because the shell would resolve it against a directory nobody chose', () => {
    expect(() => withTarget(config(), 'clinic-backup')).toThrow(/must be absolute/);
  });

  it('accepts the same path in either Windows form', () => {
    expect(withTarget(config(), 'D:\\clinic-backup').targetBashPath).toBe('/d/clinic-backup');
    expect(withTarget(config(), 'D:/clinic-backup').targetBashPath).toBe('/d/clinic-backup');
  });

  it('leaves every other key alone', () => {
    const original = config();
    const next = withTarget(original, 'E:/other');
    expect(next.uploadsDir).toBe(original.uploadsDir);
    expect(next.backupScript).toBe(original.backupScript);
    expect(next.env).toBe(original.env);
  });
});
