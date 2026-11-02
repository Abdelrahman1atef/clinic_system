import fs from 'fs';
import path from 'path';

/**
 * D3 P3: in server.ts every worker and scheduler starts only inside a `runsWorkers` block and the HTTP listener only inside `runsApi`,
 * so an `api` process starts no job and a `worker` process binds no port. (Run twice, every scheduled job would fire twice.)
 */
const source = fs.readFileSync(path.resolve(__dirname, '../../src/server.ts'), 'utf8');
const start = source.indexOf('const startServer = async');
const body = source.slice(start, source.indexOf('// Entry-point guard'));

const blocksOf = (guard: string): string => {
  let out = '';
  let from = 0;
  for (;;) {
    const at = body.indexOf(guard, from);
    if (at < 0) return out;
    const end = body.indexOf('\n    }', at);
    out += body.slice(at, end);
    from = end;
  }
};

const WORKER_STARTS = ['startAuditWorker(', 'startBillingJobs(', 'startMessageWorker(', 'startCommunicationJobs(', 'startUsageJobs(', 'startTrialJobs(', 'startLifecycleJobs(', 'startSubscriptionBillingJobs(', 'startCampaignJobs(', 'startPatientImportJobs(', 'provisionAllOrganizations('];

describe('server.ts process roles', () => {
  it('starts every worker, scheduler and start-up chore only inside a runsWorkers block', () => {
    const inside = blocksOf('if (runsWorkers(env.PROCESS_ROLE)) {');
    const outside = body.replace(inside, '');
    for (const call of WORKER_STARTS) {
      expect(inside).toContain(call);
      expect(outside).not.toContain(call);
    }
  });

  it('binds the HTTP port only inside a runsApi block', () => {
    const inside = blocksOf('if (runsApi(env.PROCESS_ROLE)) {');
    expect(inside).toContain('app.listen(');
    expect(body.replace(inside, '')).not.toContain('app.listen(');
  });

  it('keeps the key check and the Redis check for every role (the API opens sealed secrets too)', () => {
    expect(body).toContain('assertStoredKeysResolvable()');
    expect(body).toContain('checkEvictionPolicy(redisClient)');
  });
});
