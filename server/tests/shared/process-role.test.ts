import http from 'http';
import { PROCESS_ROLES, runsApi, runsWorkers } from '../../src/shared/process-role';
import { startWorkerHealthServer } from '../../src/shared/worker-health';

/** D3 P3 (process roles): which role serves HTTP, which owns the jobs, and the worker's small health listener. */
describe('process roles', () => {
  it('all = HTTP + workers; api = HTTP only; worker = jobs only - and no role runs neither', () => {
    expect(PROCESS_ROLES).toEqual(['all', 'api', 'worker']);
    expect(PROCESS_ROLES.map((r) => [r, runsApi(r), runsWorkers(r)])).toEqual([
      ['all', true, true],
      ['api', true, false],
      ['worker', false, true],
    ]);
    for (const role of PROCESS_ROLES) expect(runsApi(role) || runsWorkers(role)).toBe(true);
  });

  it('PROCESS_ROLE defaults to all and refuses an unknown value', () => {
    const load = (value: string | undefined) => {
      const before = process.env.PROCESS_ROLE;
      if (value === undefined) delete process.env.PROCESS_ROLE;
      else process.env.PROCESS_ROLE = value;
      try {
        let result: unknown;
        jest.isolateModules(() => {
          try {
            result = (require('../../src/config/env') as typeof import('../../src/config/env')).env.PROCESS_ROLE;
          } catch (err) {
            result = err;
          }
        });
        return result;
      } finally {
        if (before === undefined) delete process.env.PROCESS_ROLE;
        else process.env.PROCESS_ROLE = before;
      }
    };
    expect(load(undefined)).toBe('all');
    expect(load('worker')).toBe('worker');
    expect(String(load('bogus'))).toMatch(/PROCESS_ROLE/);
  });
});

describe('worker health listener', () => {
  const get = (port: number, url: string) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: url }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      }).on('error', reject);
    });

  it('answers GET /health with 200 and the role, and 404 for anything else', async () => {
    const server = await startWorkerHealthServer(0);
    try {
      const { port } = server.address() as { port: number };
      const ok = await get(port, '/health');
      expect(ok.status).toBe(200);
      expect(JSON.parse(ok.body)).toEqual({ status: 'ok', role: 'worker' });
      expect((await get(port, '/api/v1/patients')).status).toBe(404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
