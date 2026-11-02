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

  it('the bundled Redis has a health check', () => {
    expect(service('redis')).toContain('healthcheck:');
  });

  it('the deployment guide tells the operator to make the master key readable by the API user', () => {
    const guide = fs.readFileSync(path.join(repo, 'docs/operations/deployment.md'), 'utf8');
    expect(guide).toContain('chown 1000:1000 deploy/secrets/platform-master-key.json');
  });

  it('a push to master never cancels the run that publishes the previous one', () => {
    const ci = fs.readFileSync(path.join(repo, '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toContain("cancel-in-progress: ${{ github.ref != 'refs/heads/master' }}");
  });
});
