import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * 079 (#193): the annotation script is proved by running it, not by reading it - the first version of it passed every check and would have
 * annotated a file that does not exist, because it made the path relative to the step's `working-directory` (`server/`) while GitHub resolves
 * `file=` from the repository root. These cases run the script the way CI runs it and read what it prints.
 */
const serverRoot = path.resolve(__dirname, '../..');
const repoRoot = path.resolve(serverRoot, '..');
const script = path.join(serverRoot, 'scripts', 'annotate-jest-failures.mjs');

const runOn = (results: unknown, fileName = 'jest-results.json') => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'annotate-')), fileName);
  if (results !== undefined) fs.writeFileSync(file, typeof results === 'string' ? results : JSON.stringify(results));
  try {
    return { code: 0, out: execFileSync(process.execPath, [script, file], { cwd: serverRoot, encoding: 'utf8' }) };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string };
    return { code: failed.status ?? -1, out: failed.stdout ?? '' };
  }
};

const suite = (name: string, status: string, assertions: unknown[] = [], message?: string) => ({
  numTotalTests: assertions.length,
  testResults: [{ name, status, assertionResults: assertions, ...(message ? { message } : {}) }],
});

describe('the failing-test annotations (#193)', () => {
  it('names the file from the repository root, not from the step it runs in', () => {
    const absolute = path.join(repoRoot, 'server', 'tests', 'api', 'client.test.ts');
    const { code, out } = runOn(suite(absolute, 'failed', [{ fullName: 'a client > answers', status: 'failed', failureMessages: ['expect(x).toBe(1)\n  at line 4'] }]));
    // `file=server/tests/...`: GitHub resolves it from the root, so `tests/...` - what the working-directory gives - attaches to nothing.
    expect(out).toContain('::error file=server/tests/api/client.test.ts,line=1::a client > answers - expect(x).toBe(1)');
    expect(code).toBe(1);
  });

  it('names the suite when it died before any test ran', () => {
    const { code, out } = runOn(suite(path.join(repoRoot, 'server', 'tests', 'broken.test.ts'), 'failed', [], 'Cannot find module x\n  at line 1'));
    expect(out).toContain('::error file=server/tests/broken.test.ts::Cannot find module x');
    expect(code).toBe(1);
  });

  it('passes a green run, and fails one that wrote no results at all', () => {
    expect(runOn(suite(path.join(repoRoot, 'server', 'tests', 'a.test.ts'), 'passed', [{ fullName: 'ok', status: 'passed' }]))).toMatchObject({ code: 0 });
    const missing = runOn(undefined);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain('was not written - the test run did not finish');
    const unreadable = runOn('{ not json');
    expect(unreadable.code).toBe(1);
    expect(unreadable.out).toContain('is not valid JSON');
  });
});
