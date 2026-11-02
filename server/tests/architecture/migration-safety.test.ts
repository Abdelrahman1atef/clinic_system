import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

// check-migration-safety.mjs is an ESM script (R22). Jest's own require()/import() shims refuse to load an
// ESM file from a CommonJS test even though Node itself supports it natively (24.9+) — so this test exercises
// the script the same way CI does: as a real `node` child process, via its `--check <file...>` escape hatch
// (checks named migration.sql files directly, without needing a git history to diff against).
const scriptPath = path.resolve(__dirname, '../../scripts/check-migration-safety.mjs');
const fixturesDir = path.resolve(__dirname, 'fixtures/migration-safety');

function fixtureFile(name: string): string {
  return path.join(fixturesDir, name, 'migration.sql');
}

function runCheck(files: string[]): { status: number; stdout: string } {
  try {
    const stdout = execFileSync('node', [scriptPath, '--check', ...files], { encoding: 'utf8' });
    return { status: 0, stdout };
  } catch (err) {
    const e = err as { status: number; stdout: string };
    return { status: e.status, stdout: e.stdout };
  }
}

describe('check-migration-safety.mjs (US6, R22, FR-032)', () => {
  it('exists as a standalone script', () => {
    expect(fs.existsSync(scriptPath)).toBe(true);
  });

  it('passes an additive migration with no dangerous statement', () => {
    const { status, stdout } = runCheck([fixtureFile('additive')]);
    expect(status).toBe(0);
    expect(stdout).toMatch(/^OK {2}/m);
  });

  it('fails a DROP COLUMN migration with no rollback-safe note', () => {
    const { status, stdout } = runCheck([fixtureFile('drop-column')]);
    expect(status).toBe(1);
    expect(stdout).toMatch(/^FAIL .*\(DROP COLUMN\)/m);
  });

  it('passes the same DROP COLUMN migration once annotated with -- rollback-safe:', () => {
    const { status, stdout } = runCheck([fixtureFile('drop-column-annotated')]);
    expect(status).toBe(0);
    expect(stdout).toMatch(/^OK {2}.*\(DROP COLUMN\)/m);
  });

  it('passes an annotated RENAME TO migration', () => {
    const { status } = runCheck([fixtureFile('rename-table-annotated')]);
    expect(status).toBe(0);
  });

  it('fails the whole run when any one of several files fails', () => {
    const { status, stdout } = runCheck([fixtureFile('additive'), fixtureFile('drop-column')]);
    expect(status).toBe(1);
    expect(stdout).toMatch(/^OK {2}/m);
    expect(stdout).toMatch(/^FAIL /m);
  });

  it('reports no new migrations when none were added relative to the base', () => {
    // Same ref on both sides of the range: nothing added.
    const { status, stdout } = execFileSyncSafe(['--base', 'HEAD']);
    expect(status).toBe(0);
    expect(stdout).toMatch(/no new migrations/i);
  });

  // Finish plan D1 (audit REL-03, C7-12): an enum value added by a migration needs the same note as a dropped column.
  it('flags ALTER TYPE ... ADD VALUE without a rollback-safe note, and accepts it with one', () => {
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mig-safety-'));
    try {
      const bare = path.join(tmp, 'bare.sql');
      const noted = path.join(tmp, 'noted.sql');
      fs.writeFileSync(bare, `ALTER TYPE "AppointmentStatus" ADD VALUE 'awaiting_payment';\n`);
      fs.writeFileSync(noted, `-- rollback-safe: nothing writes the new value until the next release\nALTER TYPE "AppointmentStatus" ADD VALUE IF NOT EXISTS 'awaiting_payment';\n`);
      expect(runCheck([bare]).status).toBe(1);
      expect(runCheck([bare]).stdout).toMatch(/ADD VALUE/);
      expect(runCheck([noted]).status).toBe(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // The diff-based check does nothing on master itself - full-history mode looks at every migration against a reviewed baseline.
  it('--all passes on the repository as it is: every unannotated migration is in the reviewed baseline, and the baseline holds nothing stale', () => {
    const cwd = path.resolve(__dirname, '../..');
    let out = '';
    let status = 0;
    try {
      out = execFileSync('node', [scriptPath, '--all'], { cwd, encoding: 'utf8' });
    } catch (err) {
      const e = err as { status: number; stdout: string; stderr: string };
      status = e.status;
      out = `${e.stdout}${e.stderr}`;
    }
    expect({ status, out }).toEqual({ status: 0, out: expect.stringContaining('check-migration-safety --all:') });
  });

});

function execFileSyncSafe(args: string[]): { status: number; stdout: string } {
  try {
    const stdout = execFileSync('node', [scriptPath, ...args], {
      encoding: 'utf8',
      cwd: path.resolve(__dirname, '../..'),
    });
    return { status: 0, stdout };
  } catch (err) {
    const e = err as { status: number; stdout: string };
    return { status: e.status, stdout: e.stdout };
  }
}
