#!/usr/bin/env node
/**
 * 062 export harness / #473: what a run measured, as the job summary of the workflow that runs it.
 *
 * The reporter prints one line per test, which is 1,069 lines nobody reads on a red pull request. This turns the run's
 * JSON report into the two things a person needs: the documents that changed (each failure as `document [language] ·
 * check`, with the first line of what the check said) and the number of checks held open by `known-gaps.ts`, so a green
 * run still shows how much of the matrix is pinned rather than passing.
 *
 * Usage: node e2e/exports/ci-summary.mjs [report.json]   (default: $PLAYWRIGHT_JSON_OUTPUT_NAME)
 */
import { appendFileSync, readFileSync } from 'node:fs';

const file = process.argv[2] ?? process.env.PLAYWRIGHT_JSON_OUTPUT_NAME;
if (!file) {
  console.error('ci-summary: no Playwright JSON report - pass its path or set PLAYWRIGHT_JSON_OUTPUT_NAME');
  process.exit(1);
}

const report = JSON.parse(readFileSync(file, 'utf8'));
const rows = [];
const walk = (suites, path = []) => {
  for (const suite of suites ?? []) {
    const here = suite.title ? [...path, suite.title] : path;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const last = test.results?.[test.results.length - 1] ?? {};
        rows.push({
          // the suite path carries the spec file's name; a reader wants the document and the check, not the file
          title: [...here, spec.title].filter((t) => !t.endsWith('.spec.ts')).join(' › '),
          status: test.status,
          expected: test.expectedStatus,
          error: String(last.error?.message ?? '').split('\n')[0].replace(/\u001b\[[0-9;]*m/g, '').trim(),
        });
      }
    }
    walk(suite.suites, here);
  }
};
walk(report.suites);

const failed = rows.filter((r) => r.status === 'unexpected');
const held = rows.filter((r) => r.status === 'expected' && r.expected === 'failed');
const passed = rows.filter((r) => r.status === 'expected' && r.expected === 'passed');
const skipped = rows.filter((r) => r.status === 'skipped');
// A page is one document in one language. `sequence.spec.ts` names its tests after the document too, but those are
// not pages - they compare a rebuild with the first build - so they are not counted here.
const pages = new Set(rows.map((r) => r.title.split(' › ')[0]).filter((t) => / \[(en|ar)\]$/.test(t)));

const out = [];
out.push('## Printed pages', '');
out.push(
  `**${passed.length.toLocaleString('en-US')} passed · ${failed.length} failed · ${held.length} held open by \`known-gaps.ts\`**` +
    (skipped.length ? ` · ${skipped.length} skipped` : '') +
    ` — ${rows.length.toLocaleString('en-US')} checks over ${pages.size} pages (a document in a language)`,
  ''
);
if (failed.length > 0) {
  out.push('### What changed on the page', '', '| document | check | what it said |', '| --- | --- | --- |');
  for (const row of failed) {
    const [doc, check] = row.title.split(' › ');
    out.push(`| \`${doc}\` | ${check ?? ''} | ${row.error.replace(/\|/g, '\\|').slice(0, 160)} |`);
  }
  out.push('');
}
if (held.length > 0) {
  out.push('### Held open (known gaps, each with its reason in `e2e/exports/gaps/`)', '');
  for (const row of held) out.push(`- \`${row.title}\``);
  out.push('');
}
const text = out.join('\n');
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
