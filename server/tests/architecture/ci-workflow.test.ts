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

type Step = { uses?: string; run?: string; if?: string; with?: Record<string, unknown> };
type Job = {
  needs?: string | string[];
  if?: string;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
  steps: Step[];
};
const workflowPath = path.resolve(__dirname, '../../../.github/workflows/ci.yml');
const text = fs.readFileSync(workflowPath, 'utf8');
const workflow = yaml.safeLoad(text) as {
  permissions?: Record<string, string>;
  concurrency?: { group?: string; 'cancel-in-progress'?: string | boolean };
  on?: Record<string, Record<string, unknown>>;
  jobs: Record<string, Job>;
};
const jobs = Object.entries(workflow.jobs);

describe('CI workflow hardening (044, audit REL-01 / SEC-10)', () => {
  it('pins every action to a full commit sha, with the tag it stands for in a comment', () => {
    const unpinned = jobs.flatMap(([name, job]) =>
      job.steps.filter((step) => step.uses && !/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(step.uses)).map((step) => `${name}: ${step.uses}`),
    );
    expect(unpinned).toEqual([]);
    const lines = text.split(/\r?\n/).filter((line) => /^\s*-?\s*uses: /.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/@[0-9a-f]{40} # v\d+/);
  });

  it('gives the token read-only contents by default; only publish may write packages', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    for (const [name, job] of jobs) {
      if (name === 'publish') expect(job.permissions).toEqual({ contents: 'read', packages: 'write' });
      else expect(job.permissions).toBeUndefined();
    }
  });

  it('builds the backup image with the api and web images', () => {
    const files = workflow.jobs.build.steps.map((step) => step.with?.file).filter(Boolean);
    expect(files).toEqual(expect.arrayContaining(['server/Dockerfile', 'deploy/web.Dockerfile', 'deploy/backup/Dockerfile']));
  });

  it('runs the backup drill as the local rehearsal (new cluster, writes during the backup, every restore refusal)', () => {
    const runs = workflow.jobs['backup-restore'].steps.map((step) => step.run ?? '').join('\n');
    expect(runs).toMatch(/bash deploy\/backup\/rehearse-local\.sh/);
  });

  it('runs the public sites own tests (C7-29)', () => {
    // The landing suite shares the `web-test` job with the kit, the client shards and the console: one runner for every
    // web suite, so a clinic run wants eight jobs instead of fifteen.
    const runs = workflow.jobs['web-test'].steps.map((step) => step.run ?? '').join('\n');
    expect(runs).toContain('npm test -w landing');
    expect(runs).toContain('npm run lint -w landing');
  });

  it('serializes publishes without serializing master runs', () => {
    // 2026-12-15: the workflow-level group `ci-${{ github.ref }}` with `cancel-in-progress` false on master put every
    // master run behind the one before it, so one slow run held every later commit's verdict (run 49633211731 held
    // 49639861605 pending, no job enumerated, for 45 minutes). Both properties are asserted, because each one alone has
    // been wrong: master runs must never share a group (that is what `github.run_id` buys), and a branch or PR push must
    // still cancel the run it supersedes. The D2 publish guarantee is asserted on `publish`, where it lives.
    expect(workflow.concurrency).toEqual({
      group: "ci-${{ github.ref == 'refs/heads/master' && github.run_id || github.ref }}",
      'cancel-in-progress': "${{ github.ref != 'refs/heads/master' }}",
    });
    expect(workflow.jobs.publish.concurrency).toEqual({ group: 'publish-${{ github.ref }}', 'cancel-in-progress': false });
  });

  // 2026-12-16 (owner): he noticed CI running twice for one change — once on the pull request branch and once on
  // master after the merge — and ruled that a pull request which changes no code does not need a run at all. The
  // workflow now agrees with that rule instead of leaving the judgement to whoever is watching the checks. Measured
  // over 2026-12-14..16 before the change: 17 runs (946 runner-minutes, 15.8 runner-hours) started on a head whose
  // whole diff against master was documentation, 10 of them on 2026-12-16 alone.
  it('starts nothing for a change that is only documentation (2026-12-16)', () => {
    const documentation = ['**.md', 'docs/audits/**', 'specs/**'];
    const triggers = workflow.on as Record<string, Record<string, unknown>>;
    expect(triggers.push['paths-ignore']).toEqual(documentation);
    expect(triggers.pull_request['paths-ignore']).toEqual(documentation);
    // `paths-ignore` and not a `paths` allow-list: an ignore list cannot leave out the file that decides whether the
    // gate runs, which is the failure mode a positive filter has. GitHub refuses both keys on one event, so the pair
    // is asserted rather than assumed.
    expect(triggers.push.paths).toBeUndefined();
    expect(triggers.pull_request.paths).toBeUndefined();

    // `docs/api/openapi.json` has to keep starting a run: `lint-types` runs `npm run openapi:check`, which holds that
    // contract to the routes. Asserted through the patterns themselves, because "add `docs/**`" is the obvious-looking
    // edit that would swallow it, and a list read by eye cannot show that it did not.
    const ignored = (file: string) =>
      documentation.some((pattern) =>
        pattern.endsWith('/**')
          ? file.startsWith(pattern.slice(0, -2))
          : new RegExp(`^${pattern.replace(/[.]/g, '\\.').replace(/\*\*/g, '.*')}$`).test(file),
      );
    expect(ignored('docs/api/openapi.json')).toBe(false);
    expect(ignored('server/src/app.ts')).toBe(false);
    expect(ignored('docs/operations/logging.md')).toBe(true);
    expect(ignored('AGENTS.md')).toBe(true);
    expect(ignored('specs/079-hybrid-local-first/spec.md')).toBe(true);
  });

  it('publishes only after every other job passed — the backup drill included', () => {
    const needs = workflow.jobs.publish.needs;
    const others = Object.keys(workflow.jobs).filter((name) => name !== 'publish');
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
    const tags = jobs.flatMap(([name, job]) =>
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
    const steps = workflow.jobs.e2e.steps.filter((step) => step.if === 'failure()');
    expect(steps).toHaveLength(1);
    const run = steps[0].run ?? '';
    expect(run).toMatch(/docker compose[^\n]*logs/);
    expect(run).toMatch(/\bapi\b/);
    expect(run).toMatch(/\bweb\b/);
    // The same project name the suite itself uses (`e2e/env.ts`), or it would dump nothing and still look green.
    expect(run).toContain('-p clinic-e2e');
  });
});
