import { workflowText } from './workflows';

/**
 * #672: `npm ci` can finish its work and never exit. On 2026-12-24 that held the Windows recovery lane for 56 minutes in a step that takes one or two, with
 * nothing above it but the job's own limit of 75. The cause is not known. This holds what one such hang can cost.
 */
const yaml = require('js-yaml') as { safeLoad: (text: string) => unknown };

type Job = { 'timeout-minutes'?: number; steps: { name?: string; run?: string; 'working-directory'?: string; 'timeout-minutes'?: number }[] };

// `windows-setup.yml` and `windows-installer.yml` run the same step. They join this list with their own limit once #563 has landed.
describe.each(['windows-recovery.yml', 'windows-native.yml'])('%s', (file) => {
  it('gives the step that installs the server a limit of its own', () => {
    const { jobs } = yaml.safeLoad(workflowText(file)) as { jobs: Record<string, Job> };
    const installs = Object.values(jobs).flatMap((job) => job.steps.filter((step) => step['working-directory'] === 'server' && /^npm ci\b/m.test(step.run ?? '')));
    expect(installs).toHaveLength(1);
    expect(installs[0]['timeout-minutes']).toBe(10);
  });
});
