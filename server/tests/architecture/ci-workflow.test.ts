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

type Step = { name?: string; uses?: string; run?: string; if?: string; env?: Record<string, string>; with?: Record<string, unknown> };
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
      // #86: the sweep is the one other job that names permissions, because it reads the registry to prove each recent
      // master commit has its images. Read-only, and the assertion keeps it that way.
      else if (name === 'publish-sweep') expect(job.permissions).toEqual({ contents: 'read', packages: 'read' });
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
    // #86: the shared `publish-${{ github.ref }}` group held one running and one *pending* job, and a third publish
    // cancelled the pending one - so the middle of three merges published nothing. A group per run leaves no pending slot.
    expect(workflow.jobs.publish.concurrency).toEqual({ group: 'publish-${{ github.run_id }}', 'cancel-in-progress': false });
  });

  it('the publish sweep suppresses only named commits, each a full sha (#86)', () => {
    const job = workflow.jobs['publish-sweep'];
    const step = job.steps.find((s) => s.name?.startsWith('The last 20'));
    expect(step).toBeTruthy();
    const known = String(step?.env?.KNOWN_MISSING ?? '').trim().split(/\s+/).filter(Boolean);
    // A suppression list that can grow quietly is how guards die: one entry, a full sha, and a reason in the comment above it.
    expect(known.length).toBeLessThanOrEqual(1);
    for (const sha of known) expect(sha).toMatch(/^[0-9a-f]{40}$/);
  });

  it('publishes only after every other job passed — the backup drill included', () => {
    const needs = workflow.jobs.publish.needs;
    // `publish-sweep` is the #86 guard on the nightly schedule: it reads the registry, publishes nothing, and is not a gate
    // for a release, so it is excluded the way `publish` itself is.
    const others = Object.keys(workflow.jobs).filter((name) => name !== 'publish' && name !== 'publish-sweep');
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
