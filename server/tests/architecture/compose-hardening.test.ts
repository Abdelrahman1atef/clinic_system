import fs from 'fs';
import path from 'path';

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

  it('a push to master never cancels the run that publishes the previous one', () => {
    const ci = fs.readFileSync(path.join(repo, '.github/workflows/ci.yml'), 'utf8');
    // 2026-12-15: the guarantee moved from the workflow-level group to `publish`. At workflow level it also serialized
    // every master run behind the previous one, so one slow run held every later commit's verdict (run 49639861605
    // waited 45 minutes with no job enumerated behind 49633211731). The requirement is unchanged - the run that
    // publishes the previous commit's images is never cancelled - so the assertion follows the block to where it lives.
    // The forward search from `publish:` is safe here for a reason worth keeping: `publish` is the last job in the file,
    // so a block moved to any other job cannot be found by searching forward from it and this goes red.
    expect(ci).toMatch(
      /publish:\n[\s\S]*?concurrency:\n\s+group: publish-\$\{\{ github\.ref \}\}\n\s+cancel-in-progress: false/,
    );
    // And the workflow-level group must never be shared by master runs: `github.run_id` is what makes each one its own.
    expect(ci).toMatch(/^concurrency:\n  group: ci-\$\{\{ github\.ref == 'refs\/heads\/master' && github\.run_id \|\| github\.ref \}\}/m);
    expect(ci).toContain("  cancel-in-progress: ${{ github.ref != 'refs/heads/master' }}");
  });
});
