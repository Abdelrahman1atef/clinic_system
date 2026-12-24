#!/usr/bin/env node
/**
 * The publish sweep: every recent first-parent master commit must carry its three images, or say why it never published.
 *
 * Three exemptions, and each one is written so that the thing the sweep exists to catch still fails:
 *
 *   1. A commit whose changed files are all matched by this workflow's own `paths-ignore` list never started a run, so
 *      publish never ran and no image should exist. The list is read from `ci-main.yml` at run time rather than copied
 *      here, because a copy is a second place to drift; the exemption follows the filter that actually decides.
 *   2. A commit whose push run exists but has not concluded is skipped, because the sweep can run while that run's e2e
 *      or publish is still going - `8944e5cb` on 2026-12-16 was reported missing at 13:27:48Z and its publish succeeded
 *      at 13:43:45Z. The skip is bounded: a run that has not concluded after `STUCK_HOURS` is a failure, not a wait, so
 *      a workflow that hangs cannot hide a missing image behind "still running" forever.
 *   3. A commit whose run was cancelled, when a newer commit in the window has a push run (#559). A master push replaces
 *      the one still waiting before it, so this is what merging three times in an hour looks like, and nothing deploys the
 *      older tree. The newer commit has to have a run: a documentation-only push starts none, so it cancelled nothing, and its
 *      tree is the same code still without images.
 *      This is wider than "superseded" - any cancelled run with a newer one after it is exempt, whatever cancelled it - and
 *      that is not a hole: `newerRun` is looked for only among the commits newer than the one being decided, so the newest
 *      commit that ran has none and can never be exempt. What the sweep protects is that the deployable tip has its images.
 *
 * What is never exempt: a commit that changed a file the filter does not ignore, published nothing, and was not cancelled
 * by a newer run. A run that concluded `success` or `failure` without its images fails however many commits follow it.
 *
 * What rule 3 trades away: a genuine publish-cancellation defect on a commit that is not the tip now prints a notice instead
 * of failing. `f5a260dd` is that case - every job green and `publish` alone cancelled at 10:50:14Z by the shared group #86
 * removed. So the notice names the sha, its pull request and whether it held code: "cancelled" and "never had a result" look
 * the same in a list, and on 2026-12-24 that hid `8962a64a`, a code merge whose run was cancelled to free the queue.
 *
 * Two modes:
 *   --collect            ask git, gh and the registry for the window and decide it (what the workflow runs)
 *   --decide <file>      decide a window described by a JSON file (what the tests drive; no network, no docker)
 *
 * The window JSON is `{ now, stuckHours, patterns, knownMissing, commits: [{ sha, subject, files, run, imageExists }] }`,
 * newest commit first, where `run` is `{ id, status, conclusion, startedAt }` or null. Every decision is printed; the process
 * exits 1 when any commit fails.
 */
import { execFileSync } from 'node:child_process';
import fs, { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// `server/scripts/publish-sweep.mjs` -> the repository root, where the workflow this file checks lives.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WORKFLOW = process.env.SWEEP_WORKFLOW ?? path.join(ROOT, '.github', 'workflows', 'ci-main.yml');

const IMAGES = ['clinic-api', 'clinic-web', 'clinic-backup'];
const WINDOW = 20;
const STUCK_HOURS = 6;

/** GitHub's glob rules for `paths`/`paths-ignore`: `*` stops at `/`, `**` does not, `?` is one non-slash character. */
export function globToRegExp(pattern) {
  let out = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '*') {
      if (pattern[i + 1] === '*') {
        out += '.*';
        i += 1;
        // `docs/**` also matches nothing after the slash, and `**/x` matches `x` at the root.
        if (pattern[i + 1] === '/') i += 1;
      } else {
        out += '[^/]*';
      }
    } else if (char === '?') {
      out += '[^/]';
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`${out}$`);
}

export function matchesIgnore(file, patterns) {
  return patterns.some((pattern) => globToRegExp(pattern).test(file));
}

/** Every changed file is one the trigger ignores, so no run started and none should have. */
export function isIgnoredOnly(files, patterns) {
  return files.length > 0 && files.every((file) => matchesIgnore(file, patterns));
}

/** `57ab12cd (#574, code)`: enough to tell a merge nobody needs from one somebody is waiting for, without opening it. */
export function describeCommit({ sha, subject = '', files = [] }) {
  // A squash merge ends with its pull request, after any issue it names; a merge commit starts with it.
  const pull = /^Merge pull request #(\d+)/.exec(subject)?.[1] ?? /\(#(\d+)\)$/.exec(subject)?.[1];
  const documentation = files.length > 0 && files.every((file) => /^(docs|specs)\/|\.md$/.test(file));
  return `${sha.slice(0, 8)} (${pull ? `#${pull}` : 'no pull request named'}, ${documentation ? 'documentation only' : 'code'})`;
}

/**
 * The decision for one commit: `{ action, reason }` with action one of
 *   ok      - all three images are in the registry
 *   known   - missing, and on KNOWN_MISSING because the cause is already fixed
 *   skip    - nothing to check: the trigger ignores every file it changed, or its run has not concluded yet
 *   superseded - its run was cancelled, and `newerRun` is the commit after it that has a run of its own
 *   fail    - missing with no exemption; `reason` says which, in the words the next person needs
 */
export function decide(commit, options, newerRun = null) {
  const { sha } = commit;
  const short = sha.slice(0, 8);
  if (options.knownMissing.includes(sha)) return { action: 'known', reason: `${short} is on KNOWN_MISSING` };
  if (commit.imageExists) return { action: 'ok', reason: `${short} carries all three images` };

  if (isIgnoredOnly(commit.files ?? [], options.patterns)) {
    return {
      action: 'skip',
      reason: `${short} changed only files the push trigger ignores, so it never ran and never published: ${commit.files.join(', ')}`,
    };
  }

  const run = commit.run ?? null;
  if (run && run.status !== 'completed') {
    const startedAt = run.startedAt ? Date.parse(run.startedAt) : NaN;
    const ageHours = Number.isFinite(startedAt) ? (options.now - startedAt) / 3_600_000 : Infinity;
    if (ageHours < options.stuckHours) {
      return { action: 'skip', reason: `${short} run ${run.id} is ${run.status}; it gets ${options.stuckHours}h to conclude` };
    }
    return {
      action: 'fail',
      reason: `${short} run ${run.id} has been ${run.status} since ${run.startedAt} - past the ${options.stuckHours}h bound, so a stuck run cannot hide a missing image`,
    };
  }

  if (!run) {
    return {
      action: 'fail',
      reason: `${short} changed files the filter does not ignore and has no push run at all: ${(commit.files ?? []).join(', ')}`,
    };
  }

  if (run.conclusion === 'cancelled' && newerRun) {
    return { action: 'superseded', reason: `${describeCommit(commit)} run ${run.id} was cancelled, and ${describeCommit(newerRun)} has a newer run` };
  }

  return {
    action: 'fail',
    reason: `${short} published nothing: run ${run.id} concluded ${run.conclusion} without its images`,
  };
}

function decideWindow(window) {
  // A window with nothing in it is a failed listing, not a clean sweep: the process substitution that used to hide this
  // is why the shell version captured the list and asserted its length before using it.
  if (!Array.isArray(window.commits) || window.commits.length === 0) {
    // Every field `main` reads is present here too. An early return that drops one does not fail loudly - `main` throws on
    // the missing key after the right line has already printed, and a case that only asserts the printed line stays green
    // over the crash. That is the shape this return had until the reviewer read it.
    return {
      decisions: [],
      failures: [{ sha: '', action: 'fail', reason: 'the window is empty - the sweep inspected nothing' }],
      staleKnown: [],
    };
  }
  const options = {
    now: Date.parse(window.now),
    stuckHours: window.stuckHours ?? STUCK_HOURS,
    patterns: window.patterns,
    knownMissing: window.knownMissing ?? [],
  };
  const decisions = window.commits.map((commit, index) => {
    // Newest first, so what came after this commit is before it in the list - and only a commit with a run can have cancelled this one's.
    const newerRun = window.commits.slice(0, index).findLast((newer) => newer.run) ?? null;
    return { sha: commit.sha, ...decide(commit, options, newerRun) };
  });
  const failures = decisions.filter((decision) => decision.action === 'fail');
  // A suppression entry whose commit has left the window is one nobody will remove unless the sweep says so.
  const present = new Set(window.commits.map((commit) => commit.sha));
  const staleKnown = options.knownMissing.filter((sha) => !present.has(sha));
  return { decisions, failures, staleKnown };
}

/** `paths-ignore` for the `push` trigger of the workflow this file belongs to. */
function readIgnoreList(workflowPath) {
  const text = readFileSync(workflowPath, 'utf8');
  const lines = text.split('\n');
  const start = lines.findIndex((line) => /^ {2}push:/.test(line));
  if (start === -1) throw new Error(`${workflowPath}: no top-level \`push:\` trigger`);
  const patterns = [];
  let inIgnore = false;
  for (const line of lines.slice(start + 1)) {
    if (/^ {2}\S/.test(line)) break;
    if (/^ {4}paths-ignore:/.test(line)) {
      inIgnore = true;
      continue;
    }
    if (/^ {4}\S/.test(line)) {
      inIgnore = false;
      continue;
    }
    const item = /^ {6}- '(.+)'$/.exec(line) ?? /^ {6}- "(.+)"$/.exec(line);
    if (inIgnore && item) patterns.push(item[1]);
  }
  if (patterns.length === 0) throw new Error(`${workflowPath}: \`push:\` has no paths-ignore list to read`);
  return patterns;
}

function sh(command, args) {
  return execFileSync(command, args, { encoding: 'utf8' }).trim();
}

/**
 * The run that belongs to a commit, for **this** workflow.
 *
 * The API answers `actions/runs?head_sha=` with every workflow's runs for that commit, and a commit that is pushed twice - a rebase, a re-push after a fix -
 * has more than one. Taking the first `push` run therefore picked whichever workflow GitHub listed first: on `3b9ca8fc` the API returns `WP-01 runner parse`
 * before `CI main`, so a missing image was blamed on the wrong run and a commit could be skipped as "still running" while an unrelated workflow was mid-run.
 *
 * A push run that was cancelled is not the end of it when the workflow was dispatched on master for the same commit: `publish` runs there too, so that run is
 * judged instead, and it has to conclude and carry the images like any other. A dispatch from another branch publishes nothing and is not looked at.
 */
function selectRun(runs, workflow) {
  const own = runs.filter((run) => run.path === workflow);
  const push = own.find((run) => run.event === 'push') ?? null;
  if (push?.conclusion !== 'cancelled') return push;
  return own.find((run) => run.event === 'workflow_dispatch' && run.head_branch === 'master' && run.conclusion !== 'cancelled') ?? push;
}

function collect(workflowPath, owner) {
  const shas = sh('git', ['log', '--first-parent', `-n`, String(WINDOW), '--format=%H', 'origin/master'])
    .split('\n')
    .filter(Boolean);
  if (shas.length !== WINDOW) {
    throw new Error(`expected ${WINDOW} first-parent commits on origin/master and listed ${shas.length}`);
  }
  const commits = shas.map((sha) => {
    const subject = sh('git', ['log', '-1', '--format=%s', sha]);
    const files = sh('git', ['diff', '--name-only', `${sha}^`, sha]).split('\n').filter(Boolean);
    const runs = JSON.parse(
      sh('gh', ['api', `repos/${owner}/${repoName()}/actions/runs?head_sha=${sha}&per_page=20`]),
    ).workflow_runs;
    // The path the API reports is relative to the repository root; WORKFLOW is an absolute path on the runner.
    const chosen = selectRun(runs, path.relative(ROOT, WORKFLOW).split(path.sep).join('/'));
    const run = chosen ? { id: chosen.id, status: chosen.status, conclusion: chosen.conclusion, startedAt: chosen.run_started_at } : null;
    const imageExists = IMAGES.every((name) => {
      try {
        execFileSync('docker', ['manifest', 'inspect', `ghcr.io/${owner}/${name}:${sha}`], { stdio: 'ignore' });
        return true;
      } catch {
        return false;
      }
    });
    return { sha, subject, files, run, imageExists };
  });
  return {
    now: new Date().toISOString(),
    stuckHours: Number(process.env.STUCK_HOURS ?? STUCK_HOURS),
    patterns: readIgnoreList(workflowPath),
    knownMissing: (process.env.KNOWN_MISSING ?? '').split(/\s+/).filter(Boolean),
    commits,
  };
}

function repoName() {
  return process.env.GITHUB_REPOSITORY.split('/')[1];
}

function main(argv) {
  // `--select-runs <file>` answers one question from a fixture - which run belongs to this commit for this workflow - so the selection can be tested without
  // git, gh or docker. It prints the chosen run's id, or `none`.
  const selectIndex = argv.indexOf('--select-runs');
  if (selectIndex !== -1) {
    const fixture = JSON.parse(readFileSync(argv[selectIndex + 1], 'utf8'));
    const chosen = selectRun(fixture.runs ?? [], fixture.workflow ?? path.relative(ROOT, WORKFLOW).split(path.sep).join('/'));
    console.log(chosen ? String(chosen.id) : 'none');
    return 0;
  }
  const decideIndex = argv.indexOf('--decide');
  const window =
    decideIndex === -1
      ? collect(WORKFLOW, (process.env.GITHUB_REPOSITORY_OWNER ?? 'abdelrahman1atef').toLowerCase())
      : JSON.parse(readFileSync(argv[decideIndex + 1], 'utf8'));
  const { decisions, failures, staleKnown } = decideWindow(window);
  if (decisions.length === 0) for (const failure of failures) console.log(`::error::${failure.reason}`);
  for (const decision of decisions) {
    const prefix = decision.action === 'fail' ? '::error::' : ['skip', 'known', 'superseded'].includes(decision.action) ? 'notice: ' : '';
    console.log(`${prefix}${decision.action}: ${decision.reason}`);
  }
  for (const sha of staleKnown) console.log(`notice: ${sha} is no longer in the window - its KNOWN_MISSING entry can be deleted`);
  if (failures.length > 0) {
    console.log(`::error::${failures.length} of ${decisions.length} commits in the window published nothing and are not exempt`);
    return 1;
  }
  console.log(`swept ${decisions.length} commits: every image present, ignored, still running, superseded, or on KNOWN_MISSING`);
  return 0;
}

// `realpath` on both sides: a checkout reached through a symlink must still run itself, and a guard that silently does
// nothing when it does not is the failure this file exists to prevent.
const invokedDirectly = () => {
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (invokedDirectly()) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exit(1);
  }
}

export { decideWindow, readIgnoreList, IMAGES, WINDOW, STUCK_HOURS };
