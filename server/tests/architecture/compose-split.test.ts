import fs from 'fs';
import path from 'path';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const yaml = require('js-yaml') as { safeLoad?: (s: string) => unknown; load: (s: string) => unknown };

/** D3 P3: the split overlay runs the web tier and the jobs as two services of one image; the base file keeps the single process. */
const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../../../deploy', file), 'utf8');
const parse = (text: string) => (yaml.safeLoad ?? yaml.load)(text) as { services: Record<string, any> };

describe('compose.split.yaml', () => {
  const split = parse(read('compose.split.yaml'));
  const base = parse(read('compose.yaml'));

  it('sets the api to HTTP only and adds a worker of the same image', () => {
    expect(split.services.api.environment.PROCESS_ROLE).toBe('api');
    expect(split.services.worker.environment.PROCESS_ROLE).toBe('worker');
    expect(split.services.worker.image).toBe(base.services.api.image);
    expect(split.services.worker.build.context).toBe(base.services.api.build.context);
  });

  it('gives the worker the same drain time and hardening as the api, a health port and a probe on it', () => {
    const worker = split.services.worker;
    expect(worker.stop_grace_period).toBe('30s');
    expect(worker.security_opt).toContain('no-new-privileges:true');
    expect(worker.cap_drop).toContain('ALL');
    expect(worker.environment.WORKER_HEALTH_PORT).toBe('5001');
    expect(JSON.stringify(worker.healthcheck.test)).toContain('localhost:5001/health');
    expect(worker.depends_on.migrate.condition).toBe('service_completed_successfully');
  });

  it('leaves the base file as one process (no PROCESS_ROLE, no worker service)', () => {
    expect(JSON.stringify(base)).not.toContain('PROCESS_ROLE');
    expect(base.services.worker).toBeUndefined();
  });
});
