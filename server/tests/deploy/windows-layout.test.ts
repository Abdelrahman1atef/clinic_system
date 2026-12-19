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

/** §7.5's component table, as rows: `| Name | Responsibility |`, from the first row after the header to the first blank line. */
const componentTable = (lines: string[]): Array<{ component: string; responsibility: string }> => {
  const header = lines.findIndex((line) => line.trim() === '| Component | Responsibility |');
  if (header === -1) throw new Error('the plan no longer prints the §7.5 component table');
  const rows: Array<{ component: string; responsibility: string }> = [];
  for (const line of lines.slice(header + 2)) {
    const match = /^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$/.exec(line);
    if (!match) break;
    rows.push({ component: match[1], responsibility: match[2] });
  }
  return rows;
};

/** §7.5's "Required behavior:" bullets, up to the first blank line after them. */
const requiredBehaviours = (lines: string[]): string[] => {
  const header = lines.findIndex((line) => line.trim() === 'Required behavior:');
  if (header === -1) throw new Error('the plan no longer prints the §7.5 required behaviour list');
  const out: string[] = [];
  for (const line of lines.slice(header + 1)) {
    if (!line.trim()) {
      if (out.length) break;
      continue;
    }
    const match = /^-\s*(.+?)\.?$/.exec(line.trim());
    if (!match) break;
    out.push(match[1]);
  }
  return out;
};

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

  it('names exactly the services the plan lists, and nothing invented', () => {
    // The four the module owns, read out of the plan's own component table rather than typed here: a rename in the plan (HTTPS gateway -> TLS gateway) has to
    // reach this module or this case goes red.
    const planned = componentTable(lines)
      .map((row) => row.component)
      .filter((name) => name !== 'PostgreSQL service' && name !== 'Desktop component');
    expect(planned).toHaveLength(SERVICES.length);
    for (const row of componentTable(lines)) {
      const owned = SERVICES.find((service) => row.component.toLowerCase().includes(service.name.replace('clinic-', '')) || row.responsibility.toLowerCase().includes(service.purpose.toLowerCase().slice(0, 12)));
      if (['PostgreSQL service', 'Desktop component'].includes(row.component)) continue;
      expect(owned).toBeDefined();
    }
    // And the pair, in both directions: the plan's four rows and the module's four services describe the same set.
    expect(SERVICES.map((service) => service.name)).toEqual(['clinic-api', 'clinic-worker', 'clinic-gateway', 'clinic-recovery']);
    expect(planned.map((name) => name.replace(/\s+service$|\s+and installation coordinator$/, '').toLowerCase()).sort()).toEqual(
      ['clinic api', 'clinic worker', 'https gateway', 'recovery'].sort(),
    );
  });

  it('names no Redis anywhere in the installation, because the installation does not run one', () => {
    // 19 December 2026: the plan's §7.5 named a "Redis-compatible service" and this module carried a `Redis` data directory. Neither is true of a
    // clinic installation - the queue is pg-boss in the clinic's own database, the session store and the rate-limit window are rows in it, and the
    // `queue-driver` job in `ci.yml` runs that profile with no Redis service. The absence is asserted here rather than left to a filter above,
    // because a row that came back would bring a data directory, a backup target and a licence with it.
    expect(componentTable(lines).map((row) => row.component)).not.toContain('Redis-compatible service');
    expect(treeUnder(lines, DATA_ROOT)).not.toContain('Redis');
    expect(DATA_DIRS.map((dir) => dir.name)).not.toContain('Redis');
    expect(DATA_DIRS.find((dir) => dir.name === 'Database')?.purpose).toContain('queue');
  });

  it('carries exactly the behaviours §7.5 requires - an addition to the plan is as visible as a deletion', () => {
    // Both directions, as sets. The one-directional version of this case stayed green when a thirteenth bullet was added to the plan, which is the failure it
    // exists to catch: the plan gets amended and the code does not.
    expect([...REQUIRED_BEHAVIOURS].sort()).toEqual(requiredBehaviours(lines).sort());
  });
});
