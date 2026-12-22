/** 079 (WP-06 slice 1, task 3): the machine's facts, and the three ways they make a trustworthy package unusable here. */
import fs from 'fs';
import path from 'path';

import { evaluateFreeSpace, evaluateSchema, evaluateVersion, FREE_SPACE_FLOOR_GB, readInstalledVersion } from '../../src/cli/update/machine';
import { manifestFor, makeConfiguration, makeInstallation, SET_ONE, SET_TWO, tmpDir, GIB } from './fixtures';

describe('the machine facts (WP-06 slice 1, task 3)', () => {
  it("reads the version the installer recorded, which is a statement about this machine", () => {
    const configuration = makeConfiguration(undefined, { installedVersion: '0.1.0' });
    expect(readInstalledVersion({ configurationDir: configuration, installationDir: makeInstallation('9.9.9') })).toEqual({ ok: true, version: '0.1.0' });
  });

  it("reads nothing else, even when a package.json is sitting where a fallback would have looked", () => {
    // The fallback that used to be here pointed at `<install>\resources\app\package.json`. electron-builder does not create that directory - it packs
    // the shell into `resources\app.asar` - so on every real installation both the record and the fallback were absent and the gate refused every
    // correct update. A package.json written there anyway must not become a version source: one source, or the same defect comes back wearing a
    // different path.
    const root = tmpDir('install');
    const app = path.join(root, 'Host', 'app');
    fs.mkdirSync(app, { recursive: true });
    fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'server', version: '1.0.0' }));
    const resources = path.join(root, 'resources', 'app');
    fs.mkdirSync(resources, { recursive: true });
    fs.writeFileSync(path.join(resources, 'package.json'), JSON.stringify({ name: 'kelan-care', version: '0.1.0' }));
    const read = readInstalledVersion({ configurationDir: makeConfiguration(undefined), installationDir: app });
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(3);
    expect(read.refusal.message).toContain('installation.json');
  });

  it('refuses an installation that records no version at all, exit 3', () => {
    const read = readInstalledVersion({ configurationDir: makeConfiguration(undefined), installationDir: tmpDir('bare') });
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe(3);
    expect(read.refusal.message).toContain('records no version');
    // The remedy is part of the refusal: the person reading it can act on it, and it is true - the setup writes the record on its next run.
    expect(read.refusal.message).toContain('running the setup once more');
  });

  it('refuses the same version as an update, exit 3 (A6)', () => {
    expect(evaluateVersion(manifestFor({ version: '0.1.0' }), '0.1.0')).toEqual({
      code: 3,
      message: 'the update package is for kelancare 0.1.0, and this installation is kelancare 0.1.0',
    });
  });

  it('refuses an older version too, exit 3, with the same sentence a person needs', () => {
    expect(evaluateVersion(manifestFor({ version: '0.0.9' }), '0.1.0')?.code).toBe(3);
  });

  it('accepts a newer version', () => {
    expect(evaluateVersion(manifestFor({ version: '0.2.0' }), '0.1.0')).toBeNull();
    expect(evaluateVersion(manifestFor({ version: '0.10.0' }), '0.9.0')).toBeNull();
  });

  it('accepts an applied history that equals one declared set, whatever its order', () => {
    expect(evaluateSchema(manifestFor(), [...SET_ONE])).toBeNull();
    expect(evaluateSchema(manifestFor(), [...SET_ONE].reverse())).toBeNull();
    expect(evaluateSchema(manifestFor(), [...SET_TWO])).toBeNull();
  });

  it('refuses a database at a migration the package does not name at all, exit 3, naming it (A7)', () => {
    expect(evaluateSchema(manifestFor(), [...SET_ONE, '20261222050000_extra'])).toEqual({
      code: 3,
      message: "this installation's database is at 20261222050000_extra, which this update cannot start from",
    });
  });

  it('refuses a strict prefix of a declared set as mixed or unknown, exit 3 (A8)', () => {
    expect(evaluateSchema(manifestFor(), [SET_ONE[0]])).toEqual({
      code: 3,
      message: "this installation's database does not match any version this product can update from",
    });
  });

  it('refuses a mixture of two declared sets as mixed or unknown, exit 3 (A8)', () => {
    // Two disjoint sets, and a history that takes one migration from each: every name is one the package knows, and the set as a whole is still not
    // one it can start from. That is the case with nothing to point at, so the sentence says exactly that rather than naming a migration.
    const manifest = manifestFor({
      schema: { from: [['20261221150000_alpha', '20261221160000_alpha_two'], ['20261221170000_beta', '20261221180000_beta_two']], to: '20261230090000_inventory' },
    });
    expect(evaluateSchema(manifest, ['20261221150000_alpha', '20261221170000_beta'])).toEqual({
      code: 3,
      message: "this installation's database does not match any version this product can update from",
    });
  });

  it('refuses a database with no applied migrations, exit 3', () => {
    expect(evaluateSchema(manifestFor(), [])?.code).toBe(3);
  });

  it('refuses 2 GB free when the update needs 6, exit 3 (A10)', () => {
    expect(evaluateFreeSpace(2 * GIB)).toEqual({
      code: 3,
      message: `this machine has 2 GB free, and the update needs ${FREE_SPACE_FLOOR_GB} GB`,
    });
  });

  it('accepts the floor itself, and more', () => {
    expect(evaluateFreeSpace(FREE_SPACE_FLOOR_GB * GIB)).toBeNull();
    expect(evaluateFreeSpace(100 * GIB)).toBeNull();
  });
});
