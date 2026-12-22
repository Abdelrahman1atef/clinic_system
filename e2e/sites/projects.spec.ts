// 079 (#389): every spec file in `e2e/` is run by some config, and this is the check that says so.
//
// `npx playwright test` runs a spec only when a project's `testMatch` selects it. A file that matches none is not skipped and not warned about -
// it simply never runs, and the job reports the other tests' passes. It has happened twice here: AUD-08 recorded it for the 027-028 specs, and #395
// made the same mistake with `viewport.spec.ts`, whose first run reported 22 passed and not one of them was that file.
//
// The first version of this file read only the top level of `e2e/`, which is the same failure one directory down: the main config's `testDir` is
// recursive, so a spec added under a new subdirectory would be collected by the config, match no project, never run, and the guard would not see
// it. This walks the whole tree, and it does not trust the list of directories that are allowed to have their own config - it checks that each
// one's own config actually selects the specs in it, so a fourth directory fails here instead of slipping past.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const e2eDir = path.resolve(here, '..');

/** Directories that are output, not source. */
const NOT_SOURCE = new Set(['node_modules', 'test-results', 'playwright-report', '.auth', 'fixtures']);

/**
 * The directories that hold specs run by their own config rather than by `e2e/playwright.config.ts`. The value is that config, relative to
 * `e2e/`; the check below reads it, so an entry here is a claim this test verifies rather than a directory it skips.
 */
const OWN_CONFIG: Record<string, string> = {
  exports: 'exports/exports.config.ts',
  screens: 'screens/capture.config.ts',
  sites: 'sites/playwright.config.ts',
};

const read = (relative: string): string => fs.readFileSync(path.join(e2eDir, relative), 'utf8');

/** Every `testMatch` and `testIgnore` regex in a config file, in the order they appear. */
const patterns = (config: string, key: 'testMatch' | 'testIgnore'): RegExp[] =>
  [...config.matchAll(new RegExp(`${key}:\\s*\\/(.+?)\\/[,]?\\s*\\n`, 'g'))].map((match) => new RegExp(match[1]));

/** Every `*.spec.ts` under `e2e/`, keyed by the directory that holds it, relative to `e2e/` ('' is the top level). */
function specsByDirectory(directory = ''): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const walk = (relative: string) => {
    for (const entry of fs.readdirSync(path.join(e2eDir, relative), { withFileTypes: true })) {
      const child = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (NOT_SOURCE.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(child);
      } else if (entry.name.endsWith('.spec.ts')) {
        const owner = relative;
        found.set(owner, [...(found.get(owner) ?? []), entry.name]);
      }
    }
  };
  walk(directory);
  return found;
}

const runs = (config: string, file: string): boolean => {
  const match = patterns(config, 'testMatch');
  const ignore = patterns(config, 'testIgnore');
  return match.some((pattern) => pattern.test(file)) && !ignore.some((pattern) => pattern.test(file));
};

test('every spec file under e2e/ is selected by a config, so none of them is silently never run', () => {
  const byDirectory = specsByDirectory();
  const main = read('playwright.config.ts');

  // A directory with specs that is neither the top level nor one of the three with their own config is a decision nobody has made yet: the
  // specs in it are collected by the main config's recursive `testDir` and selected by none of its projects.
  const unclassified = [...byDirectory.keys()].filter((directory) => directory !== '' && !(directory in OWN_CONFIG));
  expect(unclassified, 'these directories hold specs and no config claims them: add one to OWN_CONFIG with the config that runs them').toEqual([]);

  // The top level, against the main config's projects.
  const projectBlocks = main.split(/\n\s*\{\n/).slice(1);
  const projects = projectBlocks
    .map((block) => ({ name: /name:\s*'([^']+)'/.exec(block)?.[1], match: /testMatch:\s*\/(.+?)\/[,]?\s*\n/.exec(block)?.[1] }))
    .filter((project): project is { name: string; match: string } => Boolean(project.name && project.match))
    .map((project) => ({ name: project.name, match: new RegExp(project.match) }));
  // If the parse stops working, this test must fail rather than pass over an empty list.
  expect(projects.map((project) => project.name)).toEqual(
    expect.arrayContaining(['critical-path', 'arabic', 'platform', 'journeys', 'viewport', 'clinical-journeys', 'exports-ui', 'signup']),
  );

  const topLevel = byDirectory.get('') ?? [];
  const unselected = topLevel.filter((file) => !projects.some((project) => project.match.test(file)));
  expect(unselected, 'these spec files match no project: `npx playwright test` will not run them').toEqual([]);
  const empty = projects.filter((project) => !topLevel.some((file) => project.match.test(file)));
  expect(empty.map((project) => project.name), 'these projects match no spec file').toEqual([]);

  // And each directory with its own config: that config must actually select the specs in it. This is the part that makes the list above a claim
  // rather than an exemption - a directory whose config stops matching its specs fails here, and so does a spec added to it that the config skips.
  for (const [directory, configPath] of Object.entries(OWN_CONFIG)) {
    const specs = byDirectory.get(directory) ?? [];
    expect(specs.length, `${directory}/ is listed as having its own config (${configPath}) but holds no spec`).toBeGreaterThan(0);
    const config = read(configPath);
    expect(patterns(config, 'testMatch').length, `${configPath} has no testMatch, so nothing there says which specs it runs`).toBeGreaterThan(0);
    const skipped = specs.filter((file) => !runs(config, file));
    expect(skipped, `these specs in ${directory}/ are not selected by ${configPath}`).toEqual([]);
  }
});
