import fs from 'fs';
import os from 'os';
import path from 'path';
import { isInside, performRelocation, relocatedArgs, relocationPlan, sweepStaleCopies } from '../../src/cli/update/relocate';

/**
 * 079 (WP-06 slice 2, #1096): the apply runs from outside the installation it replaces.
 *
 * What is proven here: the decision (a copy only on Windows, only when the CLI is inside the folder the replacement overwrites, and only once), what the
 * copy contains (the `dist` tree the CLI requires at runtime, the driver's `deploy` tree, and `node.exe`), that the driver the copy is given is the copy
 * when it was inside the installation and the original when it was not, and that a copy left behind by a dead attempt is cleaned up by the next one.
 *
 * What is not proven here, and cannot be on Linux: that Windows takes the process down when its own files are replaced. That is the measurement the
 * Windows lane makes, and this file is the half that can be proven anywhere.
 */
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'relocate-'));
const write = (file: string, text = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** An installed layout: `<install>\Host\app\dist\cli\update\cli.js`, a driver under `deploy`, and a node beside it. */
const installed = (root: string) => {
  const appRoot = path.join(root, 'Host', 'app');
  const cliFile = path.join(appRoot, 'dist', 'cli', 'update', 'cli.js');
  write(cliFile, 'the cli');
  write(path.join(appRoot, 'dist', 'cli', 'update', 'apply.js'), 'a sibling the cli requires');
  write(path.join(appRoot, 'deploy', 'windows', 'update', 'apply-update.ps1'), 'the driver');
  write(path.join(appRoot, 'deploy', 'windows', 'native', 'schema.ps1'), 'a script the driver dot-sources');
  const node = path.join(root, 'Host', 'node', 'node.exe');
  write(node, 'the runtime');
  return { appRoot, cliFile, node, driver: path.join(appRoot, 'deploy', 'windows', 'update', 'apply-update.ps1') };
};

it('does not relocate where nothing is replaced: another platform, an already-moved process, or a checkout', () => {
  const root = temp();
  const layout = installed(root);
  const base = {
    execPath: layout.node,
    cliFile: layout.cliFile,
    installationDir: layout.appRoot,
    driver: layout.driver,
    tempDir: path.join(root, 'temp'),
    runId: '1',
  };
  expect(relocationPlan({ ...base, platform: 'linux', alreadyRelocated: false })).toBeNull();
  expect(relocationPlan({ ...base, platform: 'win32', alreadyRelocated: true })).toBeNull();
  // The CLI is not inside the installation the caller named, so replacing it cannot touch this process.
  expect(relocationPlan({ ...base, platform: 'win32', alreadyRelocated: false, installationDir: path.join(root, 'elsewhere') })).toBeNull();
});

it('plans a copy outside the installation, with the CLI, the driver and the runtime in it', () => {
  const root = temp();
  const layout = installed(root);
  const plan = relocationPlan({
    platform: 'win32',
    execPath: layout.node,
    cliFile: layout.cliFile,
    installationDir: layout.appRoot,
    driver: layout.driver,
    tempDir: path.join(root, 'temp'),
    runId: '42',
    alreadyRelocated: false,
  });
  expect(plan).not.toBeNull();
  const relocation = plan as NonNullable<typeof plan>;
  expect(relocation.root).toBe(path.join(root, 'temp', 'kelancare-apply-42'));
  expect(relocation.appRoot).toBe(layout.appRoot);
  expect(relocation.node).toBe(path.join(relocation.root, 'node.exe'));
  expect(relocation.cli).toBe(path.join(relocation.root, 'dist', 'cli', 'update', 'cli.js'));
  expect(relocation.driver).toBe(path.join(relocation.root, 'app', 'deploy', 'windows', 'update', 'apply-update.ps1'));
  expect(relocation.deploy).toBe(path.join(layout.appRoot, 'deploy'));
  // The whole point, asserted rather than described: nothing the copy runs from is inside the folder the replacement overwrites.
  expect(isInside(relocation.appRoot, relocation.cli)).toBe(false);
  expect(isInside(relocation.appRoot, relocation.node)).toBe(false);
  expect(isInside(relocation.appRoot, relocation.driver)).toBe(false);
});

it('leaves a driver that is not inside the installation where it is', () => {
  const root = temp();
  const layout = installed(root);
  const driver = path.join(root, 'checkout', 'deploy', 'windows', 'update', 'apply-update.ps1');
  write(driver);
  const relocation = relocationPlan({
    platform: 'win32',
    execPath: layout.node,
    cliFile: layout.cliFile,
    installationDir: layout.appRoot,
    driver,
    tempDir: path.join(root, 'temp'),
    runId: '7',
    alreadyRelocated: false,
  });
  expect(relocation?.driver).toBe(driver);
  expect(relocation?.deploy).toBeNull();
});

it('copies the tree the CLI requires at runtime, not just its own file', () => {
  const root = temp();
  const layout = installed(root);
  const relocation = relocationPlan({
    platform: 'win32',
    execPath: layout.node,
    cliFile: layout.cliFile,
    installationDir: layout.appRoot,
    driver: layout.driver,
    tempDir: path.join(root, 'temp'),
    runId: '9',
    alreadyRelocated: false,
  }) as NonNullable<ReturnType<typeof relocationPlan>>;
  performRelocation(relocation, { execPath: layout.node });

  expect(fs.readFileSync(relocation.cli, 'utf8')).toBe('the cli');
  // The sibling is the module-not-found failure this would otherwise trade the silent death for.
  expect(fs.readFileSync(path.join(relocation.root, 'dist', 'cli', 'update', 'apply.js'), 'utf8')).toBe('a sibling the cli requires');
  expect(fs.readFileSync(path.join(relocation.root, 'app', 'deploy', 'windows', 'native', 'schema.ps1'), 'utf8')).toBe('a script the driver dot-sources');
  expect(fs.readFileSync(relocation.node, 'utf8')).toBe('the runtime');
});

it('rewrites only the driver the copy should use', () => {
  const args = ['--package', 'C:\\pkg\\v2', '--driver', 'C:\\Program Files\\KelanCare\\Host\\app\\deploy\\windows\\update\\apply-update.ps1', '--journal', 'j'];
  const rewritten = relocatedArgs(args, 'c:\\program files\\kelancare\\host\\app\\deploy\\windows\\update\\apply-update.ps1', 'C:\\Temp\\copy\\apply-update.ps1');
  expect(rewritten[3]).toBe('C:\\Temp\\copy\\apply-update.ps1');
  expect(rewritten[1]).toBe('C:\\pkg\\v2');
  expect(relocatedArgs(args, 'C:\\somewhere\\else.ps1', 'C:\\Temp\\copy\\apply-update.ps1')).toEqual(args);
});

it('clears the copies a dead attempt left behind, and keeps the one in use', () => {
  const root = temp();
  const keep = path.join(root, 'kelancare-apply-now');
  const stale = path.join(root, 'kelancare-apply-before');
  const unrelated = path.join(root, 'something-else');
  write(path.join(keep, 'node.exe'));
  write(path.join(stale, 'node.exe'));
  write(path.join(unrelated, 'file'));
  sweepStaleCopies(root, keep);
  expect(fs.existsSync(keep)).toBe(true);
  expect(fs.existsSync(stale)).toBe(false);
  expect(fs.existsSync(unrelated)).toBe(true);
});
