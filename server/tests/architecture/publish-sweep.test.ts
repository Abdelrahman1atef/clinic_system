import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * #86: the sweep exists because a merge could publish nothing and nothing said so. Two exemptions keep it from crying
 * wolf - a documentation-only commit never runs, and a run that has not concluded yet is not a missing image - and each
 * of them is a place the guard could stop being a guard. These cases pin both edges: the exemptions apply where they
 * should, and a commit that changed code and published nothing fails under every one of them.
 */
const root = path.resolve(__dirname, '../../..');
const script = path.join(root, 'server/scripts/publish-sweep.mjs');
const patterns = ['*.md', 'docs/agents/**', 'specs/**'];
const NOW = '2026-12-16T13:47:00Z';

type Window = {
  now: string;
  stuckHours: number;
  patterns: string[];
  knownMissing: string[];
  commits: Record<string, unknown>[];
};

const commit = (over: Record<string, unknown> = {}) => ({
  sha: 'a'.repeat(40),
  files: ['server/src/x.ts'],
  run: { id: 1, status: 'completed', conclusion: 'success', startedAt: '2026-12-16T12:00:00Z' },
  imageExists: true,
  ...over,
});

const sweep = (window: Partial<Window>) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-'));
  const file = path.join(dir, 'window.json');
  fs.writeFileSync(file, JSON.stringify({ now: NOW, stuckHours: 6, patterns, knownMissing: [], commits: [], ...window }));
  const result = spawnSync(process.execPath, [script, '--decide', file], { encoding: 'utf8' });
  return { status: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}` };
};

describe('the publish sweep', () => {
  it('passes a commit that carries its three images', () => {
    const { status, out } = sweep({ commits: [commit()] });
    expect(status).toBe(0);
    expect(out).toContain('ok:');
  });

  it('exempts a commit that changed only ignored files, and says which files', () => {
    const { status, out } = sweep({ commits: [commit({ files: ['specs/079/notes.md', 'docs/agents/lead.md'], imageExists: false, run: null })] });
    expect(status).toBe(0);
    expect(out).toContain('skip:');
    expect(out).toContain('specs/079/notes.md');
  });

  it('does not exempt a commit that changed one ignored file and one that is not', () => {
    const { status, out } = sweep({
      commits: [commit({ files: ['specs/079/notes.md', 'server/src/x.ts'], imageExists: false, run: null })],
    });
    expect(status).toBe(1);
    expect(out).toContain('has no push run at all');
  });

  it('skips a run that is still going, inside the bound', () => {
    const { status, out } = sweep({
      commits: [commit({ imageExists: false, run: { id: 7, status: 'in_progress', conclusion: null, startedAt: '2026-12-16T13:20:00Z' } })],
    });
    expect(status).toBe(0);
    expect(out).toContain('run 7 is in_progress; it gets 6h to conclude');
  });

  it('fails a run that never concluded, past the bound - the exemption cannot hide a drop forever', () => {
    const { status, out } = sweep({
      commits: [commit({ imageExists: false, run: { id: 8, status: 'queued', conclusion: null, startedAt: '2026-12-16T05:00:00Z' } })],
    });
    expect(status).toBe(1);
    expect(out).toContain('past the 6h bound');
  });

  it('treats a run with no start time as stuck rather than as fresh', () => {
    const { status, out } = sweep({
      commits: [commit({ imageExists: false, run: { id: 9, status: 'in_progress', conclusion: null, startedAt: null } })],
    });
    expect(status).toBe(1);
    expect(out).toContain('past the 6h bound');
  });

  it('fails a concluded run that published nothing - f5a260dd, cancelled after every other job passed', () => {
    const { status, out } = sweep({
      commits: [commit({ sha: 'f5a260dd'.padEnd(40, '0'), imageExists: false, run: { id: 10, status: 'completed', conclusion: 'cancelled', startedAt: '2026-12-16T10:26:06Z' } })],
    });
    expect(status).toBe(1);
    expect(out).toContain('concluded cancelled without its images');
  });

  /**
   * #559: a master push replaces the one still waiting before it, so a cancelled run with a newer one after it is the ordinary result of merging often in an
   * afternoon. The window is newest first, as `git log` lists it.
   */
  const cancelled = (id: number, sha: string) =>
    commit({ sha: sha.repeat(40), imageExists: false, run: { id, status: 'completed', conclusion: 'cancelled', startedAt: '2026-12-16T12:00:00Z' } });

  it('reports a cancelled run as superseded when a newer commit has a run, and names that commit', () => {
    const { status, out } = sweep({ commits: [commit({ sha: 'd'.repeat(40) }), cancelled(20, 'e')] });
    expect(status).toBe(0);
    expect(out).toContain('superseded: eeeeeeee');
    expect(out).toContain('dddddddd');
  });

  it.each([
    // A squash merge names its issue as well as its pull request, and the pull request is the last one.
    ['code, squash merged', 'feat(catalog): the allergy list is seeded (#534) (#574)', ['server/src/x.ts', 'docs/operations/x.md'], '#574, code'],
    ['documentation, merge commit', 'Merge pull request #489 from someone/docs-register', ['docs/operations/x.md', 'NOTES-x.md'], '#489, documentation only'],
    ['a push with no pull request', 'fix: straight to master', ['deploy/backup/backup.sh'], 'no pull request named, code'],
  ])('says which pull request a superseded commit was, and whether it held code: %s', (_name, subject, files, said) => {
    const older = { ...cancelled(27, 'e'), subject, files };
    const newer = commit({ sha: 'd'.repeat(40), subject: 'fix(server): the one after it (#600)' });
    const { status, out } = sweep({ commits: [newer, older] });
    expect(status).toBe(0);
    expect(out).toContain(`superseded: eeeeeeee (${said}) run 27 was cancelled, and dddddddd (#600, code) has a newer run`);
  });

  it('fails a cancelled run that nothing newer superseded, however many older commits are fine', () => {
    const { status, out } = sweep({ commits: [cancelled(21, 'e'), commit({ sha: 'd'.repeat(40) })] });
    expect(status).toBe(1);
    expect(out).toContain('run 21 concluded cancelled without its images');
  });

  it('does not take a documentation-only commit for the one that superseded it', () => {
    // A push the filter ignores starts no run, so it cancelled nothing - and its tree is the same code, still without images. Calling this superseded
    // would leave the newest code on master with no images and the sweep green.
    const { status, out } = sweep({ commits: [commit({ sha: 'd'.repeat(40), files: ['specs/079/notes.md'], imageExists: false, run: null }), cancelled(22, 'e')] });
    expect(status).toBe(1);
    expect(out).toContain('run 22 concluded cancelled without its images');
  });

  it('fails the newest of an afternoon of cancelled runs, and only that one', () => {
    const { status, out } = sweep({ commits: [cancelled(25, 'c'), cancelled(24, 'd'), cancelled(23, 'e')] });
    expect(status).toBe(1);
    expect(out).toContain('1 of 3 commits');
    expect(out).toContain('run 25 concluded cancelled without its images');
  });

  it.each([
    ['success', 'completed', 'success', 'concluded success without its images'],
    ['failure', 'completed', 'failure', 'concluded failure without its images'],
    ['a run past the bound', 'queued', null, 'past the 6h bound'],
  ])('still fails %s with no images when a newer commit is fine: only a cancelled run can be superseded', (_name, runStatus, conclusion, said) => {
    const missing = commit({ sha: 'e'.repeat(40), imageExists: false, run: { id: 26, status: runStatus, conclusion, startedAt: '2026-12-16T05:00:00Z' } });
    const { status, out } = sweep({ commits: [commit({ sha: 'd'.repeat(40) }), missing] });
    expect(status).toBe(1);
    expect(out).toContain(said);
  });

  it('accepts a known-missing commit and reports the rest of the window', () => {
    const sha = 'b'.repeat(40);
    const { status, out } = sweep({ knownMissing: [sha], commits: [commit({ sha, imageExists: false, run: null }), commit()] });
    expect(status).toBe(0);
    expect(out).toContain('known:');
  });

  it('fails the window when one commit fails, and names it', () => {
    const { status, out } = sweep({
      commits: [commit(), commit({ sha: 'c'.repeat(40), imageExists: false, run: null }), commit()],
    });
    expect(status).toBe(1);
    expect(out).toContain('1 of 3 commits');
    expect(out).toContain('cccccccc');
  });

  it('reads `*` as stopping at a slash and `**` as not', () => {
    const { status, out } = sweep({ commits: [commit({ files: ['docs/x.md'], imageExists: false, run: null })] });
    // `*.md` is the root only, so a file under docs/ is not ignored by it; `docs/agents/**` is a different pattern.
    expect(status).toBe(1);
    expect(out).toContain('has no push run at all');
  });

  it('fails an empty window instead of reporting a clean sweep over nothing, and does not crash doing it', () => {
    const { status, out } = sweep({ commits: [] });
    expect(status).toBe(1);
    expect(out).toContain('the sweep inspected nothing');
    // The exit is 1 either way, so the exit code cannot tell a decision from a crash: this case failed the window with the
    // right line and then threw `staleKnown is not iterable` behind it. Assert the absence of the throw, not just the line.
    expect(out).not.toMatch(/TypeError|is not iterable|Cannot read|undefined is not/);
  });

  /**
   * #276: the run a commit is judged by has to be **this** workflow's run.
   *
   * `actions/runs?head_sha=` answers with every workflow's runs for that commit, and a commit pushed twice has more than one. The live case is
   * `3b9ca8fc48cff1bf28f04c41b7a1e7fc0b797a97`, where the API lists `WP-01 runner parse` first and `CI main` second: taking the first `push` run blamed the
   * wrong run for a missing image, and could skip a commit as "still running" while an unrelated workflow was mid-run.
   */
  const selectRuns = (runs: unknown[]) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-runs-'));
    const file = path.join(dir, 'runs.json');
    fs.writeFileSync(file, JSON.stringify({ runs }));
    const result = spawnSync(process.execPath, [script, '--select-runs', file], { encoding: 'utf8' });
    return { status: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
  };

  it('judges a commit by this workflow\'s run, not by whichever run the API listed first', () => {
    // The fixture is the live order: another workflow first, this one second. `runs[0]` answers 111 and would be wrong.
    const chosen = selectRuns([
      { id: 111, event: 'push', path: '.github/workflows/wp01-runner-parse.yml' },
      { id: 222, event: 'push', path: '.github/workflows/ci-main.yml' },
    ]);
    expect(chosen.status).toBe(0);
    expect(chosen.out).toBe('222');
  });

  it('answers none when this workflow never ran for the commit, rather than borrowing another workflow\'s run', () => {
    // The other half of the same property: a commit this workflow has not run for is "no run", which the sweep reports as missing - not another
    // workflow's conclusion, and not "still running".
    const chosen = selectRuns([
      { id: 111, event: 'push', path: '.github/workflows/wp01-runner-parse.yml' },
      { id: 333, event: 'pull_request', path: '.github/workflows/ci-main.yml' },
    ]);
    expect(chosen.status).toBe(0);
    expect(chosen.out).toBe('none');
  });

  // 2026-12-24, `8059b10b`: its push run was cancelled by hand and the workflow dispatched again on the same commit. `publish` runs on a dispatch from master,
  // so that run is the one that carries the images.
  const ciMain = '.github/workflows/ci-main.yml';
  const cancelledPush = { id: 222, event: 'push', path: ciMain, status: 'completed', conclusion: 'cancelled', head_branch: 'master' };
  const dispatched = { id: 444, event: 'workflow_dispatch', path: ciMain, status: 'queued', conclusion: null, head_branch: 'master' };

  it('judges a commit by the run dispatched on master when its push run was cancelled', () => {
    expect(selectRuns([dispatched, cancelledPush]).out).toBe('444');
  });

  it.each([
    ['the push run was not cancelled', [dispatched, { ...cancelledPush, conclusion: 'failure' }]],
    ['the push run has not finished', [dispatched, { ...cancelledPush, status: 'in_progress', conclusion: null }]],
    ['the dispatch was from another branch, which publishes nothing', [{ ...dispatched, head_branch: 'ci/some-branch' }, cancelledPush]],
    ['the dispatched run was cancelled too', [{ ...dispatched, status: 'completed', conclusion: 'cancelled' }, cancelledPush]],
    ['the dispatch was of another workflow', [{ ...dispatched, path: '.github/workflows/ci.yml' }, cancelledPush]],
  ])('keeps the push run when %s', (_why, runs) => {
    expect(selectRuns(runs).out).toBe('222');
  });

  it('reads a non-empty paths-ignore list from the real workflow it will run against', () => {
    const text = fs.readFileSync(path.join(root, '.github/workflows/ci-main.yml'), 'utf8');
    const push = text.slice(text.indexOf('\n  push:'));
    expect(push).toContain('paths-ignore:');
    expect(push).toContain("- '*.md'");
  });
});
