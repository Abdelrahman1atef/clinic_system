/**
 * 079 (#1034): `sc.exe` is a request, not a fact.
 *
 * The restore stops the clinic's services so that no connection pool outlives the rename of the database under it. Every answer `sc.exe` gives
 * is therefore load-bearing, and three of them used to be read as one: a service that is not installed (1060), a query that could not be
 * answered, and a start that did not take. The first holds no pool and is nothing to stop; the second says nothing about the pool and must
 * refuse; the third must be named in the record instead of being counted as a service that came back.
 *
 * `spawn` is faked here - these are decisions about answers, not about Windows - and the clock is faked with it, so a poll that would take a
 * minute of real time runs in a loop of no-ops.
 */

import type { ChildResult } from '../../src/recovery/exec';
import { stateOf, windowsWriters } from '../../src/recovery/writers';

const answered = (code: number, stdout = '', stderr = ''): ChildResult => ({ code, timedOut: false, stdout, stderr });

/** What `sc query` prints for a service, in the shape the real one uses. */
const querySays = (state: string): ChildResult =>
  answered(0, `\r\nSERVICE_NAME: clinic-api\r\n        TYPE               : 10  WIN32_OWN_PROCESS\r\n        STATE              : 4  ${state}\r\n`);

/** "The specified service does not exist as an installed service": what `sc` answers, with 1060 as its exit code. */
const notInstalled = (): ChildResult => answered(1060, 'The specified service does not exist as an installed service.\r\n');

const harness = (respond: (args: string[]) => ChildResult | Error, services: string[] = ['clinic-gateway', 'clinic-api']) => {
  const calls: string[][] = [];
  let clock = 0;
  const writers = windowsWriters({
    env: {},
    spawn: async (input) => {
      calls.push(input.args);
      const answer = respond(input.args);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    services,
    now: () => clock,
    sleep: async () => {
      clock += 500;
    },
    pollIntervalMs: 500,
    stopTimeoutMs: 60_000,
    startTimeoutMs: 60_000,
  });
  return { writers, calls };
};

const stops = (calls: string[][]): string[][] => calls.filter((args) => args[0] === 'stop');
const starts = (calls: string[][]): string[][] => calls.filter((args) => args[0] === 'start');

describe('what `sc query` is read for', () => {
  it('reads the state and not the exit code, and answers nothing for output it cannot parse', () => {
    expect(stateOf(querySays('RUNNING').stdout)).toBe('RUNNING');
    expect(stateOf(querySays('STOP_PENDING').stdout)).toBe('STOP_PENDING');
    expect(stateOf('The specified service does not exist as an installed service.')).toBeNull();
  });
});

describe('stopping a service', () => {
  it('refuses when the service cannot be queried, because "I could not ask" is not "it is not running"', async () => {
    // Access denied is the shape of a restore run without the rights to ask. The pool behind that service is still live, and a rename under it
    // is exactly the defect this exists for - so the stop refuses rather than counting the service as stopped.
    const run = harness((args) => (args[0] === 'query' ? answered(5, '', 'Access is denied.\r\n') : answered(0)));
    const result = await run.writers.stop();

    expect(result).toEqual({ ok: false, detail: 'clinic-gateway could not be queried, so it is not known whether it is stopped: Access is denied.' });
    // No request was made to a service whose state is unknown.
    expect(stops(run.calls)).toEqual([]);
  });

  it('treats a service that is not installed as nothing to stop', async () => {
    const run = harness((args) => (args[0] === 'query' ? notInstalled() : answered(0)));
    const result = await run.writers.stop();

    expect(result).toEqual({ ok: true });
    expect(stops(run.calls)).toEqual([]);
  });

  it('waits for STOPPED rather than believing the request, and accepts 1062 as the state it wanted', async () => {
    let asked = 0;
    const run = harness(
      (args) => {
        if (args[0] === 'stop') return answered(1062, 'The service has not been started.\r\n');
        asked += 1;
        // RUNNING when it is first asked, then STOP_PENDING twice, then STOPPED: the request is accepted long before the service is down.
        return asked <= 1 ? querySays('RUNNING') : asked <= 3 ? querySays('STOP_PENDING') : querySays('STOPPED');
      },
      ['clinic-api'],
    );
    const result = await run.writers.stop();

    expect(result).toEqual({ ok: true });
    // One request, and three questions after it: the answer that ends the wait is the state, not the exit code.
    expect(stops(run.calls)).toEqual([['stop', 'clinic-api']]);
    expect(asked).toBe(4);
  });

  it('refuses when a service stays in STOP_PENDING past its deadline, and names the state it was in', async () => {
    const run = harness((args) => (args[0] === 'query' ? querySays('STOP_PENDING') : answered(0)));
    const result = await run.writers.stop();

    expect(result).toEqual({ ok: false, detail: 'clinic-gateway did not reach STOPPED within 60s (it is STOP_PENDING)' });
    // The first failure ends the loop: the other services are left alone, and the restore refuses from here.
    expect(stops(run.calls)).toEqual([['stop', 'clinic-gateway']]);
  });

  it('reports a query that cannot be run at all rather than throwing', async () => {
    // `spawnChild` rejects when the child cannot be started, and the caller has a sentence to put that in.
    const run = harness(() => new Error('spawn sc.exe ENOENT'));
    const result = await run.writers.stop();

    expect(result).toEqual({ ok: false, detail: 'clinic-gateway could not be queried, so it is not known whether it is stopped: sc.exe could not be run: spawn sc.exe ENOENT' });
  });
});

describe('starting a service again', () => {
  it('names the service that did not start, and still starts the others', async () => {
    const run = harness((args) => {
      // 1058 is "the service cannot be started, either because it is disabled or because it has no enabled devices associated with it".
      if (args[0] === 'start') return args[1] === 'clinic-gateway' ? answered(1058, 'The service cannot be started.\r\n') : answered(0);
      const started = run.calls.some((call) => call[0] === 'start' && call[1] === args[1]);
      return started ? querySays('RUNNING') : querySays('STOPPED');
    });
    const result = await run.writers.start();

    expect(result).toEqual({ ok: false, detail: 'clinic-gateway did not start: The service cannot be started.' });
    // The start order is the reverse of the stop order, and one service that will not come up does not keep the others down.
    expect(starts(run.calls)).toEqual([['start', 'clinic-api'], ['start', 'clinic-gateway']]);
  });

  it('waits for RUNNING rather than believing the request', async () => {
    const polls: Record<string, number> = {};
    const run = harness((args) => {
      if (args[0] === 'start') return answered(0);
      const name = args[1];
      polls[name] = (polls[name] ?? 0) + 1;
      const started = run.calls.some((call) => call[0] === 'start' && call[1] === name);
      if (!started) return querySays('STOPPED');
      // START_PENDING on the first poll after the request: `sc start` answers when the request is accepted, not when the service is up.
      return polls[name] === 2 ? querySays('START_PENDING') : querySays('RUNNING');
    });
    const result = await run.writers.start();

    expect(result).toEqual({ ok: true });
    expect(starts(run.calls)).toEqual([['start', 'clinic-api'], ['start', 'clinic-gateway']]);
  });

  it('accepts 1056 as a service that is already running', async () => {
    const run = harness((args) => {
      if (args[0] === 'start') return answered(1056, 'An instance of the service is already running.\r\n');
      // STOP_PENDING when asked, so a request is made, and RUNNING once it is - which is what 1056 said.
      return run.calls.some((call) => call[0] === 'start') ? querySays('RUNNING') : querySays('STOP_PENDING');
    });
    const result = await run.writers.start();

    expect(result).toEqual({ ok: true });
  });

  it('does not start a service that is not installed, and says so', async () => {
    const run = harness((args) => (args[0] === 'query' ? notInstalled() : answered(0)));
    const result = await run.writers.start();

    expect(result).toEqual({ ok: false, detail: 'clinic-api is not installed, so it was not started; clinic-gateway is not installed, so it was not started' });
    expect(starts(run.calls)).toEqual([]);
  });
});
