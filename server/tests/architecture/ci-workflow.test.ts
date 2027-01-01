import fs from 'fs';
import path from 'path';

/**
 * 044 (audit 2026-10-25 REL-01, SEC-10, BKP-05): the CI workflow stays switched off (owner decision 2026-10-26), but the
 * file is the release gate the day it comes back — so it is held to the hardening the audit asked for: every action pinned
 * to a commit (a moved tag cannot change what runs with the repository's token), read-only permissions by default (only
 * `publish` may write packages), the backup image built with the others, the backup drill = the proven local rehearsal,
 * and images published only after every other job passed.
 *
 * js-yaml ships with Jest (istanbul's config loader); it is read here only to parse the workflow — no runtime use.
 */
const yaml = require('js-yaml') as { safeLoad: (text: string) => unknown };

type Step = { name?: string; uses?: string; run?: string; if?: string; env?: Record<string, string>; with?: Record<string, unknown>; 'timeout-minutes'?: number; 'working-directory'?: string; 'continue-on-error'?: boolean | string };
type Job = {
  needs?: string | string[];
  if?: string;
  'timeout-minutes'?: number;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
  steps: Step[];
};
// 2026-12-16: the matrix is proved on the pull request (`ci.yml`) and only what a pull request cannot do runs after the
// merge (`ci-main.yml`). Both files are read here, because a rule that holds in one of them and not the other is a rule
// with a hole, and the hole would be in whichever file nobody remembered to update.
const readWorkflow = (name: string) => fs.readFileSync(path.resolve(__dirname, '../../../.github/workflows', name), 'utf8');
const text = readWorkflow('ci.yml');
const mainText = readWorkflow('ci-main.yml');
const workflow = yaml.safeLoad(text) as {
  permissions?: Record<string, string>;
  concurrency?: { group?: string; 'cancel-in-progress'?: string | boolean };
  on?: Record<string, Record<string, unknown>>;
  jobs: Record<string, Job>;
};
const mainWorkflow = yaml.safeLoad(mainText) as typeof workflow;
const jobs = Object.entries(workflow.jobs);
const mainJobs = Object.entries(mainWorkflow.jobs);

describe('CI workflow hardening (044, audit REL-01 / SEC-10)', () => {
  it('pins every action in every workflow file, not only the two this test started with', () => {
    // The rule held in ci.yml and ci-main.yml while a third workflow could have been added unpinned, which is exactly
    // what happened: wp01-runner-parse.yml arrived with a movable `actions/checkout@v4`. Walking the directory means a
    // new workflow is covered the moment it exists, and the count assertion means an empty glob cannot pass silently.
    const dir = path.resolve(__dirname, '../../../.github/workflows');
    const files = fs.readdirSync(dir).filter((name) => name.endsWith('.yml')).sort();
    expect(files.length).toBeGreaterThanOrEqual(3);
    const offenders: string[] = [];
    for (const name of files) {
      const lines = fs.readFileSync(path.join(dir, name), 'utf8').split(/\r?\n/).filter((line) => /^\s*-?\s*uses: /.test(line));
      for (const line of lines) if (!/@[0-9a-f]{40} # v\d+/.test(line)) offenders.push(`${name}: ${line.trim()}`);
    }
    expect(offenders).toEqual([]);
  });

  it('pins every action to a full commit sha, with the tag it stands for in a comment', () => {
    const unpinned = [...jobs, ...mainJobs].flatMap(([name, job]) =>
      job.steps.filter((step) => step.uses && !/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(step.uses)).map((step) => `${name}: ${step.uses}`),
    );
    expect(unpinned).toEqual([]);
    const lines = (text + mainText).split(/\r?\n/).filter((line) => /^\s*-?\s*uses: /.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/@[0-9a-f]{40} # v\d+/);
  });

  it('gives the token read-only contents by default; only publish may write packages', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(mainWorkflow.permissions).toEqual({ contents: 'read' });
    for (const [name, job] of jobs) expect(job.permissions).toBeUndefined();
    for (const [name, job] of mainJobs) {
      if (name === 'publish') expect(job.permissions).toEqual({ contents: 'read', packages: 'write' });
      // #86: the sweep is the one other job that names permissions, because it reads the registry to prove each recent
      // master commit has its images. Read-only, and the assertion keeps it that way. `actions: read` is what tells a
      // publish that has not finished from one that never happened; without it every merge younger than its own run reads
      // as a dropped publish.
      else if (name === 'publish-sweep') expect(job.permissions).toEqual({ contents: 'read', packages: 'read', actions: 'read' });
      // #761: `tip_guard` cancels its own run when the head it started for has already been replaced, so a superseded master
      // run stops in about thirty seconds instead of holding the suite's 35 to 57 minutes. Cancelling a run is an `actions`
      // write and nothing else is: it reads contents like every other job and writes no packages.
      else if (name === 'tip_guard') expect(job.permissions).toEqual({ contents: 'read', actions: 'write' });
      else expect(job.permissions).toBeUndefined();
    }
  });

  it('builds the backup image with the api and web images', () => {
    // Per file, not pooled: pooling lets a missing image in one workflow hide behind the other, and the backup image is
    // the one that went unbuildable for weeks unseen (044, audit BKP-05).
    for (const built of [workflow.jobs.build, mainWorkflow.jobs.build]) {
      const files = built.steps.map((step) => step.with?.file).filter(Boolean);
      expect(files).toEqual(expect.arrayContaining(['server/Dockerfile', 'deploy/web.Dockerfile', 'deploy/backup/Dockerfile']));
    }
  });

  it('runs the backup drill as the local rehearsal (new cluster, writes during the backup, every restore refusal)', () => {
    const runs = mainWorkflow.jobs['backup-restore'].steps.map((step) => step.run ?? '').join('\n');
    expect(runs).toMatch(/bash deploy\/backup\/rehearse-local\.sh/);
  });

  it('runs the public sites own tests (C7-29)', () => {
    // The landing suite shares the `web-test` job with the kit, the client shards and the console: one runner for every
    // web suite, so a clinic run wants eight jobs instead of fifteen.
    const runs = workflow.jobs['web-test'].steps.map((step) => step.run ?? '').join('\n');
    expect(runs).toContain('npm test -w landing');
    expect(runs).toContain('npm run lint -w landing');
  });

  it('serializes publishes, and never cancels a master run that has started', () => {
    // 2026-12-15: the workflow-level group `ci-${{ github.ref }}` with `cancel-in-progress` false on master put every
    // master run behind the one before it, so one slow run held every later commit's verdict (run 49633211731 held
    // 49639861605 pending, no job enumerated, for 45 minutes). Both properties are asserted, because each one alone has
    // been wrong: a master run must never wait behind a queue of older ones, and a branch or PR push must still cancel the run
    // it supersedes. The D2 publish guarantee is asserted on `publish`, where it lives.
    // 2026-12-16: the master matrix moved to `ci-main.yml`, so the pair is now one per file.
    // 2026-12-24 (#559): master runs share a group again, so the newest one can wait for the one that is running, and for no
    // other. That wait is the lesser cost: a group per run queued six runs for six merges, and cancelling the running one on
    // every merge leaves master with no verdict while merges arrive faster than a run finishes. Which runs share the group is
    // the next case.
    // 2026-12-25 (#717): the event name joined the key, so the nightly `schedule` on master does not share a slot with a
    // manual dispatch on master. The case below works that out run by run; this one keeps the cancel semantics pinned.
    expect(workflow.concurrency).toEqual({ group: 'ci-${{ github.event_name }}-${{ github.ref }}', 'cancel-in-progress': true });
    // #560: a pull request's run in `ci-main.yml` is the one exception, so the setting is written out per event.
    expect(mainWorkflow.concurrency?.['cancel-in-progress']).toBe("${{ github.event_name == 'pull_request' }}");
    // #86: the shared `publish-${{ github.ref }}` group held one running and one *pending* job, and a third publish
    // cancelled the pending one - so the middle of three merges published nothing. A group per run leaves no pending slot.
    expect(mainWorkflow.jobs.publish.concurrency).toEqual({ group: 'publish-${{ github.run_id }}', 'cancel-in-progress': false });
  });

  it('gives every master push a group of its own, so a newer push cannot replace a waiting one (2027-01-01)', () => {
    // A group is shared by every run that names it, whatever the event or the branch, and `ci-main.yml` has four triggers.
    // So the name is worked out for a run of each, rather than compared as text: a plain `ci-main` reads well and lets a
    // pull request with a migration take master's place.
    // 2027-01-01: a push carries the sha, so two pushes to master are two groups. Under the per-ref group GitHub kept one
    // running and one pending run, and the third push cancelled the pending one with 0 jobs - `7ee41779`, `cf2f354d` and
    // `733ef44a` on that night, each within two seconds of the next push's run being created - so the tip of master could
    // sit with no completed run of its own while merges kept landing on it.
    // The evaluator throws on an expression it does not know, because a group it cannot resolve would make every case below
    // pass by comparing the unresolved string to itself: the premise is asserted where it is created, not assumed.
    const groupOf = (run: Record<string, string>) =>
      (mainWorkflow.concurrency?.group ?? '').replace(/\$\{\{(.*?)\}\}/g, (_match, expression: string) => {
        const trimmed = expression.trim();
        if (trimmed in run) return run[trimmed];
        // The sha suffix is the only compound part of the name, and it is what makes a master push its own group.
        const suffix = trimmed.match(/^github\.event_name == 'push' && format\('-\{0\}', github\.sha\) \|\| ''$/);
        if (suffix) return run['github.event_name'] === 'push' ? `-${run['github.sha']}` : '';
        throw new Error(`the group reads ${trimmed}, which this case does not know how to fill in`);
      });
    const run = (event: string, ref: string, sha: string) =>
      groupOf({ 'github.event_name': event, 'github.ref': ref, 'github.sha': sha });
    const master = 'refs/heads/master';

    // The property the change exists for: two master pushes are two groups, and the same push is one.
    expect(run('push', master, 'a')).not.toBe(run('push', master, 'b'));
    expect(run('push', master, 'a')).toBe(run('push', master, 'a'));
    // A pull request keeps the per-ref group, so a new head still replaces the run for the old one - the one case where
    // replacing is what we want, because nobody needs the intermediate states of a branch.
    expect(run('pull_request', 'refs/pull/7/merge', 'a')).toBe(run('pull_request', 'refs/pull/7/merge', 'b'));
    const groups = [
      run('push', master, 'a'),
      run('schedule', master, 'a'),
      run('workflow_dispatch', master, 'a'),
      run('workflow_dispatch', 'refs/heads/some-branch', 'a'),
      run('pull_request', 'refs/pull/7/merge', 'a'),
      run('pull_request', 'refs/pull/8/merge', 'a'),
    ];
    expect(new Set(groups).size).toBe(groups.length);
  });

  it('gives the nightly schedule a group of its own on master, and still lets a pull request replace its predecessor (2026-12-25)', () => {
    // #717: `poc-linux` runs on a nightly `schedule` as well as on a manual dispatch, and both of those are a run on
    // `refs/heads/master`. Under one `ci-${{ github.ref }}` group with `cancel-in-progress`, a dispatch on master and the
    // nightly would have shared a slot and cancelled each other - the nightly lost whenever someone dispatched, and a
    // dispatch lost to the nightly - which is the blindness the nightly was added to remove, moved into the group key.
    // `ci-main.yml` answers the same collision by putting the event in the key, and this is that shape. `push` is absent
    // from this workflow's triggers, so no master push is in the comparison: a master push could never have cancelled
    // this run, and the case would be asserting a collision that does not exist.
    const groupOf = (run: Record<string, string>) =>
      (workflow.concurrency?.group ?? '').replace(/\$\{\{\s*([\w.]+)\s*\}\}/g, (_match, name: string) => {
        if (!(name in run)) throw new Error(`the group reads ${name}, which this case does not know how to fill in`);
        return run[name];
      });
    const run = (event: string, ref: string) => groupOf({ 'github.event_name': event, 'github.ref': ref });
    const master = 'refs/heads/master';

    // The property the change exists for: the two master runs of this workflow are separate groups.
    expect(run('schedule', master)).not.toBe(run('workflow_dispatch', master));
    // And the nightly is one group, so last night's run is not a reason to drop tonight's.
    expect(run('schedule', master)).toBe(run('schedule', master));
    // A pull request is untouched in behaviour: same PR, same group, so a new push still replaces the run it supersedes,
    // and two pull requests never share one.
    expect(run('pull_request', 'refs/pull/7/merge')).toBe(run('pull_request', 'refs/pull/7/merge'));
    expect(run('pull_request', 'refs/pull/7/merge')).not.toBe(run('pull_request', 'refs/pull/8/merge'));
    expect(run('pull_request', 'refs/pull/7/merge')).not.toBe(run('schedule', master));
  });

  it('every network-fetching step in the e2e job has its own timeout, inside the job budget', () => {
    // 2026-12-16: run 49847577180's e2e step stalled inside the docker build for 33 minutes and the job was killed at its
    // own 35-minute budget, which GitHub reports as `cancelled`. A step timeout fails the step by name, with its logs, and
    // keeps a stall from reading as a cancellation - and the budget it fails against is the suite's own, 14-15 minutes
    // across thirteen master runs that day, not the job's ceiling.
    for (const [file, doc] of [
      ['ci.yml', workflow],
      ['ci-main.yml', mainWorkflow],
    ] as const) {
      const e2e = (doc as unknown as { jobs: Record<string, Job> }).jobs.e2e;
      // Everything in this job that fetches over the network: the runner's own install, the browser download, and the step
      // whose docker build stalled on `npm ci` inside an image. The last one is the one that cost an evening; the first two
      // are the same class and are bounded for the same reason.
      const fetching = e2e.steps.filter((candidate) =>
        // #288: the step runs under `stdbuf -oL -eL`, so the command it starts with is a wrapper rather than the tool. The
        // prefix is allowed by name - a step that buffers its output has cost this job three rounds of diagnosis - and the
        // assertions below still hold it to a positive timeout inside the job's budget.
        /^(?:stdbuf\s+-\S+\s+-\S+\s+)?(npm ci|npx playwright install|npx playwright test)\b/.test(candidate.run ?? ''),
      );
      expect({ file, count: fetching.length }).toEqual({ file, count: 3 });
      for (const step of fetching) {
        const budget = step['timeout-minutes'];
        expect({ file, run: step.run, positive: typeof budget === 'number' && budget > 0 }).toEqual({
          file,
          run: step.run,
          positive: true,
        });
        expect({ file, run: step.run, insideJob: budget! < (e2e['timeout-minutes'] ?? Infinity) }).toEqual({
          file,
          run: step.run,
          insideJob: true,
        });
      }
    }
  });

  it('the publish sweep suppresses only named commits, each a full sha (#86)', () => {
    const job = mainWorkflow.jobs['publish-sweep'];
    const step = job.steps.find((s) => s.name?.startsWith('The last 20'));
    expect(step).toBeTruthy();
    const known = String(step?.env?.KNOWN_MISSING ?? '').trim().split(/\s+/).filter(Boolean);
    // A suppression list that can grow quietly is how guards die. Each entry is a full sha, and each one has to appear as a
    // comment line in the job that suppresses it - so an entry cannot be added without a sentence saying why. The bound is
    // the second half: two pre-#87 drops are recorded today, and a third has to come with an edit here, which is the
    // conversation the list exists to force.
    expect(known.length).toBeLessThanOrEqual(2);
    for (const sha of known) {
      expect(sha).toMatch(/^[0-9a-f]{40}$/);
      expect(mainText).toContain(`#   ${sha.slice(0, 8)} -`);
    }
  });

  // 2026-12-16 (owner): he noticed CI running twice for one change — once on the pull request branch and once on
  // master after the merge — and ruled that a pull request which changes no code does not need a run at all. The
  // workflow now agrees with that rule instead of leaving the judgement to whoever is watching the checks. Measured
  // over 2026-12-14..16 before the change: 17 runs (946 runner-minutes, 15.8 runner-hours) started on a head whose
  // whole diff against master was documentation, 10 of them on 2026-12-16 alone.
  const documentationOnly = [
    '*.md',
    '.specify/memory/constitution.md',
    'docs/agents/**',
    'docs/archive/**',
    'docs/audits/**',
    'docs/feedback/**',
    'docs/finance/**',
    'docs/process/**',
    'docs/saas-docs/**',
    'docs/walks/**',
    'specs/**',
    'docs/coworker-setup-guide.md',
    'docs/engineering-rules.md',
    'docs/feature079.md',
    'docs/mvp-specification-v1.md',
    'docs/owner-actions.md',
    'docs/rules.md',
    'docs/todo-later.md',
    'docs/user-stories-and-workflows.ar.md',
    'docs/user-stories-and-workflows.md',
  ];

  // GitHub's own meaning, not `minimatch`'s: `*` does not cross a `/` and `**` does. A checker built on the wrong
  // one passes on a list that covers nothing it claims to, which is the defect this whole file exists to catch.
  const matches = (pattern: string, file: string) => {
    let out = '';
    for (let index = 0; index < pattern.length; ) {
      if (pattern.startsWith('**/', index)) {
        out += '(?:.*/)?';
        index += 3;
      } else if (pattern.startsWith('**', index)) {
        out += '.*';
        index += 2;
      } else if (pattern[index] === '*') {
        out += '[^/]*';
        index += 1;
      } else {
        out += pattern[index].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        index += 1;
      }
    }
    return new RegExp(`^${out}$`).test(file);
  };

  it('starts nothing for a change that is only documentation (2026-12-16)', () => {
    const triggers = workflow.on as Record<string, Record<string, unknown>>;
    const mainTriggers = mainWorkflow.on as Record<string, Record<string, unknown>>;
    // The list has to be in both files: `ci.yml` is the pull request, `ci-main.yml` is the default branch, and a change
    // that is only documentation must start neither.
    expect(triggers.pull_request['paths-ignore']).toEqual(documentationOnly);
    expect(mainTriggers.push['paths-ignore']).toEqual(documentationOnly);
    // `paths-ignore` and not a `paths` allow-list: an ignore list cannot leave out the file that decides whether the
    // gate runs, which is the failure mode a positive filter has. GitHub refuses both keys on one event, so the pair
    // is asserted rather than assumed.
    expect(triggers.pull_request.paths).toBeUndefined();
    expect(mainTriggers.push.paths).toBeUndefined();

    // What has to keep starting a run, through the patterns themselves rather than by eye: `**.md` was the first
    // draft of this list and it covered the runbook, the playbook and the deployment guide that three tests read.
    for (const file of [
      'docs/api/openapi.json',
      'docs/operations/logging.md',
      'docs/operations/deployment.md',
      'docs/production_logging_playbook_extracted.md',
      'server/src/app.ts',
    ]) {
      expect(documentationOnly.some((pattern) => matches(pattern, file))).toBe(false);
    }
    for (const file of ['AGENTS.md', 'docs/engineering-rules.md', 'docs/audits/x/y.txt', 'docs/process/review-verdicts.md', 'specs/079-hybrid-local-first/spec.md']) {
      expect(documentationOnly.some((pattern) => matches(pattern, file))).toBe(true);
    }
  });

  // The invariant, not the one file. The first draft ignored `**.md`, which swallowed three files tests read; nothing
  // would have failed until the next code pull request went red for a documentation edit it never touched, which is
  // the delayed and misattributed red this test exists to prevent. So the list is checked against the tree: every
  // literal in a test file that names a file that exists must not be matched by it. This file's own literals are
  // fixtures and are skipped.
  it('ignores no file a test reads (2026-12-16)', () => {
    const repoRoot = path.resolve(__dirname, '../../../');
    const patterns = (workflow.on as Record<string, Record<string, string[]>>).pull_request['paths-ignore'];
    const self = path.resolve(__filename);
    const reads = new Set<string>();
    for (const tree of ['server/tests', 'client/src', 'admin/src', 'packages/ui/src', 'e2e']) {
      const directory = path.join(repoRoot, tree);
      if (!fs.existsSync(directory)) continue;
      for (const entry of fs.readdirSync(directory, { recursive: true }) as string[]) {
        const full = path.join(directory, entry);
        if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry) || path.resolve(full) === self) continue;
        if (!fs.statSync(full).isFile()) continue;
        const text = fs.readFileSync(full, 'utf8');
        for (const match of text.matchAll(/['"`]([A-Za-z0-9_./-]+\.(?:md|mdx|txt|tsv|jsonl|json))['"`]/g)) {
          const candidate = match[1];
          if (fs.existsSync(path.join(repoRoot, candidate))) reads.add(candidate);
        }
      }
    }
    // A walk that found nothing passes. Three files are known to be read, so naming them is the assertion that the
    // walk ran rather than that it found nothing to complain about.
    expect(reads.size).toBeGreaterThan(2);
    expect([...reads]).toEqual(expect.arrayContaining(['docs/operations/logging.md']));
    const ignored = [...reads].filter((file) => patterns.some((pattern) => matches(pattern, file)));
    expect(ignored).toEqual([]);
  });

  it('starts a master push with the tip guard, so a replaced head costs half a minute instead of the suite (#761)', () => {
    // #761: while a 35-to-57-minute suite holds the shared group, the merge that replaced it waits in the pending slot and
    // the merge after that cancels that pending run with jobs 0 (51833054096 on `2acd5a53f`, 51840129813 on `73764ee73`).
    // The guard is what turns that hour of runner time into half a minute: every job that can run on a push waits behind it.
    // 2027-01-01: the per-sha group removes the pending slot on a push, so this is now the guard for a run started on a sha
    // that is no longer the tip by the other routes - a dispatch, or a re-run of an old run - and it stays because those
    // still exist.
    const guard = mainWorkflow.jobs.tip_guard;
    expect(guard).toBeTruthy();
    const gated = Object.entries(mainWorkflow.jobs)
      // `publish-sweep` runs on the nightly schedule and a dispatch only, so no push can ever replace its head.
      .filter(([name]) => name !== 'tip_guard' && name !== 'publish-sweep')
      .map(([name, job]) => ({ name, needs: Array.isArray(job.needs) ? job.needs : [job.needs] }));
    expect(gated.length).toBeGreaterThan(3);
    for (const job of gated) expect({ name: job.name, waits: job.needs.includes('tip_guard') }).toEqual({ name: job.name, waits: true });

    // And a replaced head ends as `cancelled`, never as `success`: green is a verdict the head did not earn, and the sweep in
    // this same file reads a concluded-green run without its images as a missing publish.
    const runs = guard.steps.map((step) => step.run ?? '').join('\n');
    expect(runs).toContain('gh run cancel');
    expect(runs).toContain('github.sha');
    // 51847669994 on `3027402f`: the first run of this guard did everything right except the one call it exists for - the
    // other seven jobs skipped, and the run concluded `failure` instead of `cancelled` because `gh run cancel <id>` with no
    // repository answers `failed to determine base repo: failed to run git: fatal: not a git repository`. This job checks
    // nothing out, so there is no working tree to read the repository from, and the call has to name it.
    const cancel = runs.split('\n').find((line) => line.includes('gh run cancel')) ?? '';
    // The value, not just the flag: `--repo` pointing at another repository would pass a check that only asked for the
    // flag, and a cancel aimed somewhere else is the same failure with a worse disguise.
    expect(cancel).toContain('--repo "${{ github.repository }}"');
  });

  it('publishes only after every other job passed — the backup drill included', () => {
    const needs = mainWorkflow.jobs.publish.needs;
    // `publish-sweep` is the #86 guard on the nightly schedule: it reads the registry, publishes nothing, and is not a gate
    // for a release, so it is excluded the way `publish` itself is.
    const others = Object.keys(mainWorkflow.jobs).filter((name) => name !== 'publish' && name !== 'publish-sweep');
    expect([...(Array.isArray(needs) ? needs : [needs])].sort()).toEqual(others.sort());
  });

  // #73: an OCI repository name must be lowercase and this account's login is not (`Abdelrahman1atef`), so a tag built from
  // `${{ github.repository_owner }}` was rejected on every master run with "repository name must be lowercase" - and
  // `publish` runs only on master, so no pull request ever saw it.
  //
  // What this case does: it takes every `tags:` value and substitutes each `${{ ... }}` expression, then requires the result to
  // be a lowercase OCI repository name. The substitution is the whole point - a login or a repository path can carry capitals,
  // so those expressions become a mixed-case placeholder (`MixedCaseOwner`) and everything else a lowercase one. That is what
  // makes master's file fail: `ghcr.io/MixedCaseOwner/clinic-api:placeholder` is not lowercase. Substituting every expression
  // with a lowercase placeholder instead would pass on the defect too.
  //
  // What it does NOT cover, so nobody reads a green run as more than it is: an expression is only ever as good as its value, and
  // `${{ steps.X.outputs.Y }}` gets the lowercase placeholder because a step output is opaque here. A tag built from a step
  // output that forgot to lowercase would pass this check. What is proven is "no tag interpolates a raw owner or repository
  // path" - which is #73 - not "every step that feeds a tag lowercases".
  it('publishes to a lowercase OCI repository name (#73)', () => {
    const MIXED_CASE = 'MixedCaseOwner';
    const LOWER = 'placeholder';
    const substitute = (value: string) =>
      value
        .replace(/\$\{\{\s*(github\.repository_owner|github\.actor|github\.repository)\s*\}\}/g, MIXED_CASE)
        .replace(/\$\{\{[^}]*\}\}/g, LOWER);
    const tags = [...jobs, ...mainJobs].flatMap(([name, job]) =>
      job.steps
        .filter((step) => typeof step.with?.tags === 'string')
        .map((step) => ({ job: name, tag: substitute(String(step.with?.tags)) })),
    );
    expect(tags.length).toBeGreaterThan(0);
    const offenders = tags.filter(({ tag }) => !/^[a-z0-9][a-z0-9./_-]*:[a-z0-9._-]+$/.test(tag)).map(({ job, tag }) => `${job}: ${tag}`);
    expect(offenders).toEqual([]);
  });

  it('dumps the api and web container logs when the e2e run fails (#19)', () => {
    // The API runs in a container, so its own record of a failure dies with the runner and a red e2e run used to come
    // back as "500" with nothing to read - diagnosing one meant reproducing it by hand. The job log is where a person
    // looks first, so the failure step has to put the containers' output there, not only in the Playwright artifact.
    // e2e runs in both files now - the pull request gate and the post-merge backstop - so both have to keep the log dump.
    for (const e2eJob of [workflow.jobs.e2e, mainWorkflow.jobs.e2e]) {
      const steps = e2eJob.steps.filter((step) => step.if === 'failure()');
      expect(steps).toHaveLength(1);
      const run = steps[0].run ?? '';
      expect(run).toMatch(/docker compose[^\n]*logs/);
      expect(run).toMatch(/\bapi\b/);
      expect(run).toMatch(/\bweb\b/);
      // The same project name the suite itself uses (`e2e/env.ts`), or it would dump nothing and still look green.
      expect(run).toContain('-p clinic-e2e');
    }
  });
});
describe('the queue compatibility record states the version it measured', () => {
  it('takes the version from the server, and keeps the label free of one', () => {
    // The defect this exists for: the step passed the label "postgres 15 (the version a clinic installs)" to the script while the service above it was
    // `postgres:16-alpine`, and the label was written into `queue-compat.json` and uploaded as the artifact. A measurement that records a version it did
    // not run on is the one kind of record nobody re-checks.
    const ci = readWorkflow('ci.yml');
    const label = /queue-compat\.mjs "[^"]+" "([^"]+)"/.exec(ci)?.[1];
    expect(label).toBeDefined();
    expect(label).not.toMatch(/\b\d+\b/);
    const script = fs.readFileSync(path.resolve(__dirname, '../../scripts/queue-compat.mjs'), 'utf8');
    expect(script).toContain("current_setting('server_version')");
    expect(script).toContain('serverVersion');
    expect(script).toMatch(/JSON\.stringify\(\{ label, serverVersion/);
  });

  // 079 (#119): a high advisory on a dev-only path had no gate at all - the two full audits ended in `|| true`, so nothing could fail on
  // one. No audit step may be neutered again, and the gate that includes dev dependencies has to be there by name.
  it('lets no audit step be swallowed, and gates dev dependencies too', () => {
    const text = readWorkflow('ci.yml');
    // A step, not a line: `|| true` is one way to disarm an audit and `continue-on-error: true` on the line below is another, so the
    // assertion reads the whole step. The command's behaviour is npm's and it has been shown to fail; the workflow is the only part
    // that can be quietly switched off.
    const steps: string[][] = [];
    let step: { indent: number; lines: string[] } | null = null;
    for (const line of text.split('\n')) {
      if (!line.trim()) { step?.lines.push(line); continue; }
      const indent = line.length - line.trimStart().length;
      if (/^\s*- /.test(line)) {
        if (step) steps.push(step.lines);
        step = { indent, lines: [line] };
      } else if (step && indent > step.indent) step.lines.push(line);
      else {
        if (step) steps.push(step.lines);
        step = null;
      }
    }
    if (step) steps.push(step.lines);
    const auditSteps = steps.filter((lines) => lines.some((line) => line.includes('npm audit')));
    expect(auditSteps.length).toBeGreaterThanOrEqual(4);
    for (const lines of auditSteps) {
      const body = lines.join('\n');
      expect(body).not.toContain('|| true');
      expect(body).not.toMatch(/continue-on-error:\s*true/);
    }
    expect(text).toContain('npm audit --audit-level=high');
    expect(text).toContain('npm audit --omit=dev --audit-level=high');
  });

  // 079 (#193): the server suite runs only in CI, so a red shard has to say which test failed where it is read. The test step writes
  // Jest's JSON and the step after it turns the failures into annotations - and it is the step that fails the job, including when no
  // results file was written, because a run that produced none did not finish.
  it('fails the shard at the test step on master, where there is no annotation step to do it (#1134)', () => {
    // `ci-main.yml` runs the same three shards without the annotate step, so there the test step's own status is the only gate - which is why the
    // pull-request workflow may not keep a flag that the post-merge one does not have.
    const masterTest = (mainWorkflow.jobs as Record<string, Job>)['server-test'];
    expect(masterTest).toBeDefined();
    const run = masterTest.steps.find((step) => step.run?.includes('npx jest --shard='));
    expect(run?.run).not.toContain('|| true');
    expect(run?.['continue-on-error']).toBeUndefined();
  });

  it('annotates the failing server tests, and fails the shard on them', () => {
    const text = readWorkflow('ci.yml');
    const serverTest = (workflow.jobs as Record<string, Job>)['server-test'];
    expect(serverTest).toBeDefined();
    const run = serverTest.steps.find((step) => step.run?.includes('npx jest --shard='));
    expect(run?.run).toContain('--json');
    expect(run?.run).toContain('--outputFile=jest-results.json');
    // #1134: the step reports what it performed. It ended in `|| true` until this case said otherwise, which made a shard that ran failing tests read
    // `server tests (shard 3/3): success` in the step list - a status that is a value the step swallowed rather than a thing it did.
    expect(run?.run).not.toContain('|| true');
    expect(run?.['continue-on-error']).toBeUndefined();
    const annotate = serverTest.steps.find((step) => step.run?.includes('annotate-jest-failures.mjs'));
    expect(annotate).toBeDefined();
    // `always()`: the annotation has to appear even though the step before it can now fail.
    expect(annotate?.if).toBe('always()');
    // #1134: this step is the shard's only gate - it is what turns a failed suite, a missing results file and a malformed one into a red job. So
    // nothing may swallow its exit status and nothing may skip it: a `|| true` or a `continue-on-error` here would make every failing server test
    // green, and no other step would notice, because the test step above is no longer allowed to be the one that fails.
    expect(annotate?.run).not.toContain('|| true');
    expect(annotate?.['continue-on-error']).toBeUndefined();
    // Tied together, not asserted separately: renaming the results file in one step and not the other has to red this test rather than a run.
    const resultsFile = /--outputFile=(\S+)/.exec(run?.run ?? '')?.[1];
    expect(resultsFile).toBe('jest-results.json');
    expect(annotate?.run).toBe(`node scripts/annotate-jest-failures.mjs ${resultsFile}`);
    // Both steps read and write that file in the same directory, so they have to run in the same one.
    expect(annotate?.['working-directory']).toBe(run?.['working-directory']);
  });
});
