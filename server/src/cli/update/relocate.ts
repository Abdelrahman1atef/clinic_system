/**
 * 079 (WP-06 slice 2, #1096): where the apply runs from, and why it cannot run from the installation it is replacing.
 *
 * A Windows process cannot replace the files it is running from. `replacing` runs the package's own installer over the installation, so an apply that
 * runs out of `<install>\Host\app\dist\cli` is asking Windows to overwrite the files mapped into the process doing the overwrite. Windows does not
 * refuse that cleanly: the process is gone, with no exit code of its own, nothing on stderr, and no journal line after the phase it was in. That is
 * exactly the shape #1096 recorded - `replacing/started` as the last entry, the driver's `OK replacing` printed, and the CLI's process dead at 414.5s.
 *
 * So before any phase runs, the apply is copied out of the installation and the copy performs the replacement. What has to be copied is everything the
 * apply itself executes: its `dist` tree (the CLI requires its siblings at runtime - the compiled output is not bundled), the driver's `deploy` tree
 * when the driver lives in the installation too, and `node.exe`, which is also a file of the process and also inside what the installer overwrites.
 *
 * Two rules keep this from becoming a second copy of the update logic:
 *
 *   - Only the files that are *executed* are copied. The package, the journal, the configuration and the clinic's data are read from where they
 *     already are, so nothing is relocated that the phases are supposed to act on.
 *   - The driver still prefers the installed copies of the scripts it dot-sources (`migrating` runs the schema step that came in with the program just
 *     replaced, not the one this copy was made from), so relocating the driver cannot freeze the old version's logic into the rest of the update.
 *
 * The plan is a pure function of the paths, so the decision is testable without Windows; one function performs it.
 */
import fs from 'fs';
import path from 'path';

/** What runs where, once the apply has been moved out of the installation. */
export type Relocation = {
  /** The folder the apply runs from. Outside the installation, by construction. */
  root: string;
  /** The copy of node that runs the copy of the CLI. */
  node: string;
  /** The copied CLI entry point. */
  cli: string;
  /** The driver to use: its copy when it lives in the installation, the path it was given otherwise. */
  driver: string;
  /** The folder the `replacing` phase overwrites, named so the caller can say so in one line. */
  appRoot: string;
  /** The `deploy` tree to copy, or null when the driver is not inside the installation and nothing of it needs moving. */
  deploy: string | null;
  /** Where the copy of `dist` comes from. */
  dist: string;
};

/** Case- and separator-insensitive, because this decides whether one path is under another on Windows. */
const normalise = (value: string): string => path.resolve(value).replace(/\\/g, '/').toLowerCase();

/** True when `child` is `parent` or sits under it. */
export const isInside = (parent: string, child: string): boolean => {
  const p = normalise(parent);
  const c = normalise(child);
  return c === p || c.startsWith(`${p}/`);
};

/**
 * Where the apply has to run from, or null when it can run where it is.
 *
 * Null is the answer in three cases, and each is a fact rather than a fallback: this is not Windows (the phases exist only there, and a Linux fixture
 * replaces nothing); this process is already the copy (the marker, so the copy does not relocate itself forever); or the CLI is not running from the
 * installation the caller named, which means the replacement overwrites nothing this process is using - a developer's checkout, for instance.
 */
export const relocationPlan = (input: {
  platform: NodeJS.Platform;
  /** `process.execPath`: the node that would be replaced along with everything else. */
  execPath: string;
  /** `__filename`: the CLI's own file, which is what makes this process a file inside the installation. */
  cliFile: string;
  /** The folder the `replacing` phase overwrites, as the caller named it (`...\Host\app`). */
  installationDir: string;
  /** The driver the caller was given. */
  driver: string;
  /** `os.tmpdir()`: outside the installation on every Windows machine. */
  tempDir: string;
  /** One folder per attempt, so two applies on one machine cannot overwrite each other's copy. */
  runId: string;
  /** True when this process is already the relocated copy. */
  alreadyRelocated: boolean;
}): Relocation | null => {
  if (input.platform !== 'win32') return null;
  if (input.alreadyRelocated) return null;

  const appRoot = path.resolve(input.installationDir);
  const cliFile = path.resolve(input.cliFile);
  if (!isInside(appRoot, cliFile)) return null;

  const dist = path.join(appRoot, 'dist');
  const deploy = path.join(appRoot, 'deploy');
  const root = path.join(path.resolve(input.tempDir), `kelancare-apply-${input.runId}`);
  const driver = path.resolve(input.driver);
  const driverMoves = isInside(deploy, driver);

  return {
    root,
    node: path.join(root, 'node.exe'),
    cli: path.join(root, 'dist', path.relative(dist, cliFile)),
    driver: driverMoves ? path.join(root, 'app', 'deploy', path.relative(deploy, driver)) : driver,
    appRoot,
    deploy: driverMoves ? deploy : null,
    dist,
  };
};

/**
 * Make the copy the plan describes. Throws rather than half-copying: a relocation that failed part way would run a program with a missing module, which
 * is the module-not-found failure this change exists to avoid trading for the silent death.
 */
export const performRelocation = (relocation: Relocation, input: { execPath: string }): void => {
  fs.rmSync(relocation.root, { recursive: true, force: true });
  fs.mkdirSync(relocation.root, { recursive: true });
  fs.cpSync(relocation.dist, path.join(relocation.root, 'dist'), { recursive: true });
  if (relocation.deploy !== null) {
    fs.cpSync(relocation.deploy, path.join(relocation.root, 'app', 'deploy'), { recursive: true });
  }
  // The node that runs the copy is a file of the process as much as the scripts are, and it is inside the folder the installer overwrites too.
  fs.copyFileSync(input.execPath, relocation.node);
};

/**
 * Remove copies left behind by earlier attempts, best effort.
 *
 * Windows keeps a running program's image locked, so an apply that died mid-phase leaves its folder with a `node.exe` that cannot be deleted; the next
 * attempt is the first moment it can be. Failures are ignored on purpose: a leftover in `%TEMP%` is untidy, and refusing an update over one would be
 * worse.
 */
export const sweepStaleCopies = (tempDir: string, keep: string): void => {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(tempDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('kelancare-apply-')) continue;
    const candidate = path.join(tempDir, entry.name);
    if (normalise(candidate) === normalise(keep)) continue;
    try {
      fs.rmSync(candidate, { recursive: true, force: true });
    } catch {
      // Still locked by a process that is still running. The next attempt will get it.
    }
  }
};

/** The arguments the copy is given: the caller's own, with the driver pointing at the copy when there is one. */
export const relocatedArgs = (args: readonly string[], from: string, to: string): string[] => {
  const copy = [...args];
  for (let index = 0; index < copy.length - 1; index += 1) {
    if (copy[index] === '--driver' && normalise(copy[index + 1]) === normalise(from)) {
      copy[index + 1] = to;
    }
  }
  return copy;
};
