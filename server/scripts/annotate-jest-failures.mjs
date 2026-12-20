#!/usr/bin/env node
/**
 * 079 (#193): a red shard must say which test failed where it is read.
 *
 * The server suite runs only in CI, and a failing shard used to mean downloading a log and searching it. Jest can write its results as
 * JSON; this turns them into GitHub annotations - `::error file=...,line=...::` - so the failing assertion and its suite appear on the
 * run itself. The exit code carries the same answer, so the step fails when a test does.
 *
 * It is deliberately strict about a missing file: a run that produced no results did not finish, and reporting "no failures" for it
 * would be the same silent green this repository keeps paying for.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = process.argv[2];
if (!file) {
  console.log('::error::annotate-jest-failures: no results file was given');
  process.exit(1);
}
if (!fs.existsSync(file)) {
  console.log(`::error::annotate-jest-failures: ${file} was not written - the test run did not finish`);
  process.exit(1);
}

/**
 * GitHub resolves `file=` from the **repository root**, not from the step's `working-directory` - and this step runs in `server/`. A path
 * relative to the current directory names `tests/api/client.test.ts`, which does not exist, so the annotation attaches to nothing and the run
 * looks annotated. The root is taken from this file's own location (`server/scripts/…`), so it does not depend on where the step runs.
 */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const relative = (name) => {
  const inside = path.relative(repoRoot, path.resolve(name)).split(path.sep).join('/');
  // A file outside the repository cannot be annotated; naming it as it came is more use than a `../..` path GitHub will reject.
  return inside.startsWith('..') ? name.split(path.sep).join('/') : inside;
};
const oneLine = (text, limit = 900) => text.replace(/\r?\n/g, ' ').replace(/%/g, '%25').slice(0, limit);

let results;
try {
  results = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (error) {
  console.log(`::error::annotate-jest-failures: ${file} is not valid JSON (${error.message})`);
  process.exit(1);
}

const failedSuites = [];
for (const suite of results.testResults ?? []) {
  if (suite.status !== 'failed') continue;
  const suiteFile = relative(suite.name);
  const assertions = (suite.assertionResults ?? []).filter((assertion) => assertion.status === 'failed');
  if (assertions.length === 0) {
    // A suite that failed before any test ran (a module that will not load, a hook that threw): name the suite, because there is no
    // assertion to name.
    const first = (suite.message ?? 'the suite failed before any test ran').split('\n').find((line) => line.trim()) ?? 'the suite failed';
    failedSuites.push(suiteFile);
    console.log(`::error file=${suiteFile}::${oneLine(first)}`);
    continue;
  }
  for (const assertion of assertions) {
    const first = (assertion.failureMessages?.[0] ?? 'failed').split('\n').find((line) => line.trim()) ?? 'failed';
    const line = assertion.location?.line ?? 1;
    failedSuites.push(suiteFile);
    console.log(`::error file=${suiteFile},line=${line}::${oneLine(`${assertion.fullName} - ${first}`)}`);
  }
}

const suites = new Set(failedSuites).size;
if (suites === 0) {
  console.log(`annotate-jest-failures: no failing tests (${results.numTotalTests ?? '?'} ran)`);
  process.exit(0);
}
console.log(`::error::${failedSuites.length} failing test(s) in ${suites} suite(s) - see the annotations above`);
process.exit(1);
