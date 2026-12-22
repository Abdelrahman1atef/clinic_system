// 079 (#389): every spec file in `e2e/` is run by some project, and this is the check that says so.
//
// `npx playwright test` runs a spec only when a project's `testMatch` selects it. A file that matches none is not skipped, not warned about - it
// simply never runs, and the job reports the other tests' passes. It has happened twice here: AUD-08 recorded it for the 027-028 specs, and #395
// made the same mistake with `viewport.spec.ts` - its first run reported 22 passed and not one of them was that file. The guard belongs where the
// mistake is invisible: this runs in the `sites` job, on every pull request, with no stack.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const e2eDir = path.resolve(here, '..');

/** The projects the main config defines: `name` and the `testMatch` beside it. */
function projects(): { name: string; match: RegExp }[] {
  const config = fs.readFileSync(path.join(e2eDir, 'playwright.config.ts'), 'utf8');
  const found: { name: string; match: RegExp }[] = [];
  const blocks = config.split(/\n\s*\{\n/).slice(1);
  for (const block of blocks) {
    const name = /name:\s*'([^']+)'/.exec(block)?.[1];
    const pattern = /testMatch:\s*\/(.+?)\/[,]?\s*\n/.exec(block)?.[1];
    if (!name || !pattern) continue;
    found.push({ name, match: new RegExp(pattern) });
  }
  return found;
}

/** Every spec the suite owns, by the same rule the config uses: `*.spec.ts`, minus the capture and these site specs. */
function specFiles(): string[] {
  return fs
    .readdirSync(e2eDir)
    .filter((entry) => entry.endsWith('.spec.ts'))
    .sort();
}

test('every spec file in e2e/ is selected by a project, so none of them is silently never run', () => {
  const defined = projects();
  // If the parse stops working, this test must fail rather than pass over an empty list.
  expect(defined.map((p) => p.name)).toEqual(
    expect.arrayContaining(['critical-path', 'arabic', 'platform', 'journeys', 'viewport', 'clinical-journeys', 'exports-ui', 'signup']),
  );

  const unselected = specFiles().filter((file) => !defined.some((project) => project.match.test(file)));
  expect(unselected, 'these spec files match no project: `npx playwright test` will not run them').toEqual([]);

  // And the other direction: a project that matches nothing is a project whose spec was renamed or deleted, and its `dependencies` still hold up
  // the projects after it for no reason.
  const files = specFiles();
  const empty = defined.filter((project) => !files.some((file) => project.match.test(file)));
  expect(empty.map((p) => p.name), 'these projects match no spec file').toEqual([]);
});
