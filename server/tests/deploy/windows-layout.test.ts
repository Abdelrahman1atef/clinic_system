export {};

import fs from 'fs';
import path from 'path';
import { DATA_ROOT, INSTALL_ROOT, INSTALL_DIRS, DATA_DIRS, LAYOUT, REQUIRED_BEHAVIOURS, SERVICES } from '../../src/deploy/windows-layout';

/**
 * 079 WP-06 §7.5: the installation's layout is the plan's, not an installer author's convenience.
 *
 * The check reads the plan's own tree out of `master-plan-r3.md` and compares it to `deploy/windows/layout.mjs`. It is a pair assertion on purpose: the way this
 * goes wrong is not a typo, it is someone adding a directory to the installer (or renaming one) and nobody noticing that the plan says otherwise - and a clinic's
 * database in a directory the plan does not name is a directory nobody's backup covers.
 */
const PLAN = path.resolve(__dirname, '../../../specs/079-hybrid-local-first/master-plan-r3.md');

/** The tree under a root line, as the plan prints it (`    Name\`). */
const treeUnder = (lines: string[], root: string): string[] => {
  // The plan prints the root with a trailing backslash (`C:\\Program Files\\Kelancare\\`); the constant is the same path without it.
  const start = lines.findIndex((line) => line.trim().replace(/\\$/, '') === root);
  if (start === -1) throw new Error(`the plan no longer prints ${root}`);
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    // The plan prints the tree as `    Name\` inside a fenced block, and the backslash is the only thing after the name.
    const match = /^\s+([A-Za-z]+)\\?$/.exec(line);
    if (!match) break;
    out.push(match[1]);
  }
  return out;
};

describe('the Windows installation layout matches the plan (§7.5)', () => {
  const lines = fs.readFileSync(PLAN, 'utf8').split('\n');

  it('installs the same directories the plan names', () => {
    expect(treeUnder(lines, INSTALL_ROOT)).toEqual(LAYOUT.install);
  });

  it('keeps the same data directories the plan names', () => {
    expect(treeUnder(lines, DATA_ROOT)).toEqual(LAYOUT.data);
  });

  it('says what every directory is for and who may write it, so a permission set is derivable', () => {
    for (const dir of [...INSTALL_DIRS, ...DATA_DIRS]) {
      expect(dir.purpose.length).toBeGreaterThan(10);
      expect(dir.writableBy).toMatch(/^[a-z-]+$/);
    }
    // The two that must never be writable by the services that read them.
    expect(DATA_DIRS.find((d) => d.name === 'Secrets')?.writableBy).toBe('installer');
    expect(DATA_DIRS.find((d) => d.name === 'Database')?.writableBy).toBe('database-service');
  });

  it('names the four services the plan lists, and nothing invented', () => {
    const planned = ['Clinic API service', 'Clinic worker service', 'HTTPS gateway', 'Recovery and installation coordinator'];
    expect(SERVICES).toHaveLength(planned.length);
    expect(SERVICES.map((s) => s.name)).toEqual(['clinic-api', 'clinic-worker', 'clinic-gateway', 'clinic-recovery']);
  });

  it('carries every behaviour §7.5 requires, so the ones not yet built can be named as not built', () => {
    for (const behaviour of REQUIRED_BEHAVIOURS) expect(lines.join('\n')).toContain(behaviour);
  });
});
