import { fenceClinic, fenceCommand } from '../../src/cli/update/fence';
import type { ChildResult, SpawnInput } from '../../src/recovery/exec';

/**
 * 079 WP-06 slice 2: the fence the apply shares with the restore.
 *
 * What is proven: off Windows it refuses rather than pretending the clinic is stopped; on Windows it answers with the restore's own verification -
 * STOPPED from `sc query` is a stop, and a query that cannot be answered is a refusal rather than "it is not running". What is not proven here: that
 * `sc.exe` really stops a service - that is the #1041 proof on a real machine, and this file drives the same code it drove.
 */
const result = (code: number, stdout = '', stderr = ''): ChildResult => ({ code, stdout, stderr, timedOut: false });

/**
 * A machine where the services are running until they are told to stop, and answer STOPPED afterwards. The state is kept because that is the fact
 * the fence is built on: it stops what is running and verifies what it stopped, so a fake that answered STOPPED to everything would prove nothing.
 */
const stoppedMachine = (calls: string[]) => {
  const stopped = new Set<string>();
  return async (input: SpawnInput): Promise<ChildResult> => {
    const args = input.args.join(' ');
    calls.push(args);
    const [, service] = input.args;
    if (args.startsWith('query')) return result(0, `STATE              : ${stopped.has(service) ? '1  STOPPED' : '4  RUNNING'}\n`);
    stopped.add(service);
    return result(0, '');
  };
};

it('refuses off Windows instead of claiming a clinic it did not stop', async () => {
  const outcome = await fenceClinic({ platform: 'linux' });
  expect(outcome.code).toBe(3);
  expect(outcome.line).toContain('nothing was touched');
});

it('stops the three services and reports the restore\'s own verification', async () => {
  const calls: string[] = [];
  const outcome = await fenceClinic({ platform: 'win32', env: {}, spawn: stoppedMachine(calls) });
  expect(outcome.code).toBe(0);
  expect(outcome.line).toContain('every service answered STOPPED');
  // Gateway first, so nothing new is accepted while the API goes down - the order the restore uses, not a new one.
  expect(calls.filter((call) => call.startsWith('stop')).map((call) => call.split(' ')[1])).toEqual(['clinic-gateway', 'clinic-api', 'clinic-worker']);
});

it('a query that cannot be answered is a refusal, not a clinic that is not running', async () => {
  const calls: string[] = [];
  const outcome = await fenceClinic({
    platform: 'win32', env: {},
    spawn: async (input: SpawnInput) => {
      calls.push(input.args.join(' '));
      if (input.args.join(' ').startsWith('query')) return result(5, '', 'Access is denied.');
      return result(0, '');
    },
  });
  expect(outcome.code).toBe(3);
  expect(outcome.line).toContain('could not be stopped');
});

it('a spawn that fails is a sentence naming the service, not a stack trace', async () => {
  // The writers catch a spawn that rejects and answer with it, so the refusal says which service and why - and never exits 0.
  const outcome = await fenceCommand({
    platform: 'win32', env: {},
    spawn: () => { throw new Error('the service control manager did not answer'); },
  });
  expect(outcome.code).toBe(3);
  expect(outcome.line).toContain('clinic-gateway');
  expect(outcome.line).toContain('did not answer');
  expect(outcome.line).not.toContain('at ');
});

it('a fault outside the writers is caught too, and still refuses', async () => {
  // The outer catch is the belt: whatever is unexpected in here is a refusal with a sentence, because the one thing this command must never do is
  // exit 0 without having established that the clinic is stopped.
  const outcome = await fenceCommand({ get platform(): NodeJS.Platform { throw new Error('boom'); } });
  expect(outcome.code).toBe(3);
  expect(outcome.line).toContain('the fence could not finish');
});
