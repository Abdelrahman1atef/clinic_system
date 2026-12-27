import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

/**
 * #934: what a suite needs to give the same answer on a Windows developer machine as on the Linux runner. A case that fails on every clean
 * checkout hides the one that fails for a reason.
 */
const windows = process.platform === 'win32';

/** For a case about what a script does on Linux: reported as skipped on Windows, where the script takes another branch. */
export const itOnPosix = windows ? it.skip : it;

/** A path as `sh` reads it: Git Bash takes `C:\x` for a remote called `C`, and `/c/x` for the folder. */
export const shPath = (file: string): string =>
  windows ? file.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_match, drive: string) => `/${drive.toLowerCase()}`) : file;

/** Whether a tracked script is executable. NTFS has no such bit, so Windows reads the mode git committed, which is the one a checkout gets. */
export const isExecutable = (file: string): boolean =>
  windows
    ? execFileSync('git', ['ls-files', '-s', '--', path.basename(file)], { cwd: path.dirname(file), encoding: 'utf8' }).startsWith('100755')
    : (fs.statSync(file).mode & 0o111) > 0;
