/**
 * 079 WP-01: the Linux harness and the PowerShell runner have to describe the same twenty-three cases, or the two evidence
 * sets cannot be joined case by case.
 *
 * The Linux side declares its case order and its coverage in `linux-harness/run-all.mjs`; the workflow declares the
 * coverage again, as a covered list and a not-covered list, in the status reader; and the runner declares the order in
 * `runner/wp01.ps1`. Three declarations that agree today are three declarations that can drift. Deleting one id from the
 * driver and from the reader would leave a run that is green over twenty-two ids while the Windows run still has
 * twenty-three, which is the shape mismatch the harness exists to remove - so this test holds all of them to the
 * runner's list rather than to each other.
 *
 * What it does not cover: whether a case behaves the same on both platforms, or whether a note is useful. It checks
 * identity, order, and that every case the harness does not run names an artefact that exists on disk.
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * js-yaml ships with Jest (istanbul's config loader) and has no declaration file in this project; the three sibling
 * workflow tests read it the same way rather than adding a dependency. It is used here only to parse `ci.yml`.
 */
const yaml = require('js-yaml') as { safeLoad: (text: string) => unknown };

const repoRoot = path.resolve(__dirname, '../../..');
const wp01Dir = path.join(repoRoot, 'specs/079-hybrid-local-first/work-packages/wp-01');
const read = (file: string) => fs.readFileSync(file, 'utf8');
const idsIn = (text: string): string[] => text.match(/POC-\d{3}/g) ?? [];

/** The text between `open` and the first `close` after it, so a list is read from its own declaration. */
const slice = (source: string, open: string, close: string): string => {
  const start = source.indexOf(open);
  if (start < 0) throw new Error(`could not find "${open}" - the declaration this test reads has moved or been renamed`);
  const end = source.indexOf(close, start + open.length);
  if (end < 0) throw new Error(`could not find "${close}" after "${open}"`);
  return source.slice(start, end);
};

const runnerSource = read(path.join(wp01Dir, 'runner/wp01.ps1'));
const driverSource = read(path.join(wp01Dir, 'linux-harness/run-all.mjs'));
const workflow = yaml.safeLoad(read(path.join(repoRoot, '.github/workflows/ci.yml'))) as {
  jobs: Record<string, { steps: { name?: string; run?: string }[] }>;
};

const runnerOrder = idsIn(slice(runnerSource, '$script:CaseOrder = @(', ')'));
const driverOrder = idsIn(slice(driverSource, 'const CASE_ORDER = [', '];'));
const driverCovered = idsIn(slice(driverSource, 'const COVERED = new Set([', ']);'));
const unported = [...slice(driverSource, 'const UNPORTED = {', '};').matchAll(/'(POC-\d{3})':\s*'([^']+)'/g)].map((match) => ({
  id: match[1],
  file: match[2],
}));

const readerStep = (workflow.jobs['poc-linux']?.steps ?? []).find((step) => step.name === 'read the case statuses');
const reader = readerStep?.run ?? '';
const readerCovered = idsIn(slice(reader, 'const COVERED = [', '];'));
const readerNotCovered = idsIn(slice(reader, 'const NOT_COVERED = [', '];'));

describe('WP-01 Linux harness parity with the PowerShell runner', () => {
  it('runs the runner\'s case order, id for id and in the same order', () => {
    expect(runnerOrder.length).toBeGreaterThan(0);
    expect(driverOrder).toEqual(runnerOrder);
  });

  it('covers a case for every id it does not write as not_implemented', () => {
    const unportedIds = unported.map((entry) => entry.id);
    expect(new Set(driverCovered).size).toBe(driverCovered.length);
    expect(driverCovered.filter((id) => unportedIds.includes(id))).toEqual([]);
    expect([...driverCovered, ...unportedIds].sort()).toEqual([...runnerOrder].sort());
  });

  it('declares the same coverage in the workflow status reader', () => {
    expect(reader).not.toBe('');
    expect(readerCovered).toEqual(driverCovered);
    expect(readerNotCovered).toEqual(unported.map((entry) => entry.id));
    expect(readerCovered.filter((id) => readerNotCovered.includes(id))).toEqual([]);
    expect([...readerCovered, ...readerNotCovered].sort()).toEqual([...runnerOrder].sort());
  });

  it('names an artefact that exists for every case the harness does not run', () => {
    const missing = unported.filter((entry) => !fs.existsSync(path.join(wp01Dir, entry.file))).map((entry) => `${entry.id} -> ${entry.file}`);
    expect(missing).toEqual([]);
  });
});
