import fs from 'fs';
import path from 'path';
import { workflowDeclaring } from './workflows';

/** Finish plan D2 (audit C7-23, C7-24, C7-29): the compose file and the workflow carry the hardening that can be checked without a stack. */
const repo = path.resolve(__dirname, '../../..');
const compose = fs.readFileSync(path.join(repo, 'deploy/compose.yaml'), 'utf8');
const service = (name: string): string => {
  const start = compose.indexOf(`\n  ${name}:`);
  const next = compose.slice(start + 1).search(/\n  [a-z0-9_-]+:\n/);
  return compose.slice(start, next < 0 ? undefined : start + 1 + next);
};

describe('compose hardening', () => {
  it('the API gets time to drain, cannot gain privileges and holds no Linux capability', () => {
    const api = service('api');
    expect(api).toContain('stop_grace_period: 30s');
    expect(api).toContain('no-new-privileges:true');
    expect(api).toMatch(/cap_drop:\s*\n\s*- ALL/);
  });

  // 2026-11-10 (audit C7-23, C7-24 remainder)
  it('every service the stack builds has memory limits and cannot gain privileges; web keeps only the capabilities it uses on a read-only file system', () => {
    for (const name of ['web', 'migrate', 'api', 'backup']) {
      expect(service(name)).toMatch(/mem_limit: /);
      expect(service(name)).toContain('no-new-privileges:true');
    }
    for (const name of ['migrate', 'api', 'backup']) expect(service(name)).toMatch(/cap_drop:\s*\r?\n\s*- ALL/);
    const web = service('web');
    expect(web).toMatch(/cap_drop:\s*\r?\n\s*- ALL/);
    expect(web).toContain('read_only: true');
    expect(web).toContain('- NET_BIND_SERVICE');
    expect(web).toMatch(/tmpfs:\s*\r?\n\s*- \/tmp/);
  });

  // 079 T071-02 (#222): the run's record is written from a trap after a stop signal, so this service needs a stop window sized for that record rather
  // than Docker's default 10 s - the fix is only as good as the time it is given to write the row.
  it('the backup service gets a stop window for the record it writes on the way down', () => {
    expect(service('backup')).toContain('stop_grace_period: 30s');
  });

  it('deploy.sh stops before anything runs when the master key file is missing (the api mounts it with create_host_path: false)', () => {
    const deploy = fs.readFileSync(path.join(repo, 'deploy/scripts/deploy.sh'), 'utf8');
    const check = deploy.indexOf('secrets/platform-master-key.json ]');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(deploy.indexOf('PREV_FILE=.release-previous'));
  });

  it('the API gets the master key file only, never the whole secrets folder, and is labelled for the autoheal overlay', () => {
    const api = service('api');
    expect(api).not.toMatch(/\.\/secrets:\/run\/secrets/);
    expect(api).toContain('source: ./secrets/platform-master-key.json');
    expect(api).toContain('create_host_path: false');
    expect(api).toMatch(/autoheal: 'true'/);
    const split = fs.readFileSync(path.join(repo, 'deploy/compose.split.yaml'), 'utf8');
    expect(split).not.toMatch(/\.\/secrets:\/run\/secrets/);
    expect(split).toContain('source: ./secrets/platform-master-key.json');
    expect(fs.readFileSync(path.join(repo, 'deploy/compose.autoheal.yaml'), 'utf8')).toContain('AUTOHEAL_CONTAINER_LABEL: autoheal');
  });

  it('the bundled Redis has a health check', () => {
    expect(service('redis')).toContain('healthcheck:');
  });

  it('the deployment guide tells the operator to make the master key readable by the API user', () => {
    const guide = fs.readFileSync(path.join(repo, 'docs/operations/deployment.md'), 'utf8');
    expect(guide).toContain('chown 1000:1000 deploy/secrets/platform-master-key.json');
  });

  it('publish has no queue to be dropped from, and the scheduled sweep is the guard for the class', () => {
    const ci = workflowDeclaring('publish').text;
    // #86: one shared `publish-<ref>` group with `cancel-in-progress: false` protected the *running* job and nothing else.
    // GitHub keeps one running job and one pending job per group, so a third publish cancelled the older *pending* one and
    // the middle of three merges published nothing - run 49759526321 at 5d4cdbe4 entered at 09:23:38 behind #75's publish
    // (09:21:40-09:25:48) and was cancelled at 09:25:32, 19 seconds before #77's publish started at 09:25:51. A group per
    // run leaves no pending slot, so there is nothing to drop.
    //
    // What this case cannot do, and why the sweep exists: a unit test cannot read a workflow run, so it cannot see a job
    // that never ran. The guard for the class is the scheduled `publish-sweep` job, which asks the registry whether each
    // recent master commit has its three images. This case pins the config property that removes the queue and pins the
    // sweep itself, so deleting the real guard goes red here too.
    expect(ci).toMatch(/publish:\n[\s\S]*?concurrency:\n\s+group: publish-\$\{\{ github\.run_id \}\}\n\s+cancel-in-progress: false/);
    expect(ci).toMatch(/publish-sweep:\n[\s\S]*?if: github\.event_name == 'schedule'/);
    // 2026-12-16: the sweep's decisions moved out of inline shell and into `server/scripts/publish-sweep.mjs`, which
    // `server/tests/architecture/publish-sweep.test.ts` drives case by case - a documentation-only commit is exempt, a run
    // that is still going is skipped, a run past the bound fails, and a commit that changed code and published nothing
    // fails under both exemptions. What stays here is the wiring the behaviour depends on: the job runs the script, and it
    // hands it the suppression list and the bound rather than letting either be hardcoded in the script.
    expect(ci).toContain('run: node server/scripts/publish-sweep.mjs');
    // The suppression list is **wired**, not necessarily populated: the sweep reports an entry that has left the window and asks for it to be deleted, so an empty
    // list is the healthy state and a pattern that demands a sha turns housekeeping into a red build. What this asserts is that the variable reaches the script
    // from the workflow rather than being hardcoded in it.
    expect(ci).toMatch(/KNOWN_MISSING: "/);
    expect(ci).toMatch(/STUCK_HOURS: '\d+'/);
    // #86 review: the sweep must not be able to pass on a listing it never got. The script fails an empty window rather
    // than reporting a clean sweep over nothing, and that case is one of its tests.
    expect(fs.existsSync(path.join(repo, 'server/scripts/publish-sweep.mjs'))).toBe(true);
    // #559 narrowed what this line used to hold ("a master run is never cancelled by a newer one"): a master run that has
    // started is still never cancelled, `publish` included.
    // 2027-01-01: a push carries the sha, so a waiting master run is no longer replaced either - nothing on master is
    // dropped before it starts because another push arrived. A pull request keeps the per-ref group, where a new head
    // replacing the run for the old one is what we want. The whole block is asserted, not just the group, so a change to
    // the cancel expression is caught here as well.
    const concurrencyBlock = [
      'concurrency:',
      "  group: ci-main-${{ github.event_name }}-${{ github.ref }}${{ github.event_name == 'push' && format('-{0}', github.sha) || '' }}",
      "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
    ].join('\n');
    expect(ci).toContain(concurrencyBlock);
  });
});
