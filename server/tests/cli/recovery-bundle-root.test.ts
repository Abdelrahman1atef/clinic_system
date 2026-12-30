import fs from 'fs';
import os from 'os';
import path from 'path';
import { findBundleRoot } from '../../src/cli/clinic-recovery';

/**
 * 079: `clinic-recovery` finds the installation's `deploy/` from where the program sits. The two layouts put the program at different depths - a
 * checkout at `server/src/cli`, an installation at `Host\app\dist\cli` - and the default used to assume the checkout, so on an installed machine it
 * resolved one folder too high and an update's first phase looked for `Host\deploy\backup\backup.sh` where the file is at
 * `Host\app\deploy\backup\backup.sh`.
 *
 * Nothing caught it because every other caller states the root: the service definition passes `--bundle-root`, and the proof does too. So the case
 * that matters is the one nobody had written - the program asked for the root with no argument, on an installed layout.
 */
describe('clinic-recovery: the bundle root it finds for itself', () => {
  const made: string[] = [];

  /** A tree with `deploy/backup/backup.sh` at `root`, and the program at `root/<program>`; returns the program's directory. */
  const layout = (root: string, program: string): string => {
    const programDir = path.join(root, program);
    fs.mkdirSync(path.join(root, 'deploy', 'backup'), { recursive: true });
    fs.writeFileSync(path.join(root, 'deploy', 'backup', 'backup.sh'), '#!/bin/sh\n', 'utf8');
    fs.mkdirSync(programDir, { recursive: true });
    made.push(root);
    return programDir;
  };

  afterAll(() => {
    for (const root of made) fs.rmSync(root, { recursive: true, force: true });
  });

  it('finds the root of an installed layout, two folders above the program', () => {
    const host = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-installed-'));
    made.push(host);
    // The installation puts the scripts at `Host\app\deploy` and the program at `Host\app\dist\cli`.
    const programDir = layout(path.join(host, 'app'), path.join('dist', 'cli'));
    // The bug: the old default was three levels up, which is the host, where there is no deploy/ at all.
    expect(findBundleRoot(programDir)).toBe(path.join(host, 'app'));
  });

  it('finds the root of a checkout, three folders above the program', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-checkout-'));
    const programDir = layout(repo, path.join('server', 'src', 'cli'));
    expect(findBundleRoot(programDir)).toBe(repo);
  });

  it('refuses by name when there are no scripts to find, instead of returning a folder that looks plausible', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-nothing-'));
    const programDir = path.join(empty, 'app', 'dist', 'cli');
    fs.mkdirSync(programDir, { recursive: true });
    made.push(empty);
    expect(() => findBundleRoot(programDir)).toThrow(/looked for deploy.*backup.*backup\.sh in/);
    expect(() => findBundleRoot(programDir)).toThrow(/--bundle-root/);
  });
});
