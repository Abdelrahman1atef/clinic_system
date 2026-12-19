import fs from 'fs';
import path from 'path';

/**
 * 079 (#290): `deploy/backup/rehearse-local.sh` hung for an hour with no stage named.
 *
 * Run 50450046847 attempt 1 (`backup-restore` on master `96a7a047`) was killed at exactly `1h0m0s` and its log printed
 * nothing between `Run bash deploy/backup/rehearse-local.sh` and the post-job cleanup — not even the first `step` line,
 * because every docker call before it went to `/dev/null` with no timeout, and `set -e` aborts without a message of its
 * own. The same tree passed in 2m21s on a re-run, so the tree was fine and the stall was environmental; the cost was the
 * diagnosis, not the failure.
 *
 * This is the structural guard for the fix, and it is a proxy for a property the script's own run cannot show in CI: a
 * job that stalls must fail the stage it is in, by name, inside a bounded time. It reads the script and asserts:
 *
 * 1. a `step` names the stage before the first docker call — the log says where it is from the first second;
 * 2. every docker invocation is bounded by `timeout` — a daemon that stops answering fails that call instead of the job;
 * 3. the EXIT trap prints the stage that failed, so a `set -e` abort is attributed rather than silent;
 * 4. the readiness waits poll a deadline and fail the stage by name (a bounded call inside an unbounded loop would still
 *    spend an hour, sixty attempts at a time).
 *
 * Rule 3 of `docs/engineering-rules.md` — the gate is proved to bite: each classifier below is run over a mutated copy
 * of the real script with the protection removed, and must report the violation.
 */
const SCRIPT = path.resolve(__dirname, '../../../deploy/backup/rehearse-local.sh');
const script = fs.readFileSync(SCRIPT, 'utf8');
const lines = script.split('\n');

/** A line that runs docker: not a comment, not one of the script's own PASS/FAIL/echo messages that mention it. */
const runsDocker = (line: string) => !line.trimStart().startsWith('#') && !/^(failed|pass|echo|printf)\b/.test(line.trimStart()) && /\bdocker\s/.test(line);

/** Docker invocations with no `timeout "$LIMIT"` immediately in front of them. */
const unboundedDockerCalls = (text: string): string[] =>
  text
    .split('\n')
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => runsDocker(line))
    .flatMap(({ line, number }) => {
      const found: string[] = [];
      for (const match of line.matchAll(/\bdocker\s/g)) {
        const prefix = line.slice(0, match.index);
        if (!/timeout\s+"?\$?[A-Za-z_][A-Za-z0-9_]*"?\s*$/.test(prefix)) found.push(`${number}: ${line.trim()}`);
      }
      return found;
    });

/** The first `step` line, and whether a `step` comes before the first docker invocation. */
const firstStepIndex = lines.findIndex((line) => /^step\s+"/.test(line));
const firstDockerIndex = lines.findIndex(runsDocker);
/** The first thing the script actually does: the `remove_all` call (its definition above is not a call). */
const firstCallIndex = lines.findIndex((line) => /^remove_all\s*$/.test(line));

/** Readiness waits: a `wait_for` poll with a deadline that fails by name, not a fixed sleep. */
const hasDeadlineWait = (text: string) => /wait_for\(\)\s*\{/.test(text) && /did not become ready within/.test(text);

/** The EXIT trap names the stage that failed, with the stage it was in. */
const namesFailingStage = (text: string) => {
  const exit = text.match(/on_exit\(\)\s*\{([\s\S]*?)\n\}/);
  return !!exit && /FAILED in stage: %s/.test(exit[1]) && /\$\{?CURRENT_STEP\}?/.test(exit[1]) && /trap on_exit EXIT/.test(text);
};

describe('rehearse-local.sh names the stage it stalls in (079 #290)', () => {
  it('prints a stage before its first docker call', () => {
    expect(firstStepIndex).toBeGreaterThan(-1);
    expect(firstDockerIndex).toBeGreaterThan(-1);
    expect(firstCallIndex).toBeGreaterThan(-1);
    expect(firstStepIndex).toBeLessThan(firstCallIndex);
    // The stage it prints first is the one that used to be silent: clearing what an earlier run left behind.
    expect(lines[firstStepIndex]).toMatch(/^step "0\./);
  });

  it('bounds every docker call with a timeout', () => {
    expect(unboundedDockerCalls(script)).toEqual([]);
  });

  it('polls readiness to a deadline instead of waiting on a fixed sleep', () => {
    expect(hasDeadlineWait(script)).toBe(true);
  });

  it('names the failing stage on the way out', () => {
    expect(namesFailingStage(script)).toBe(true);
  });
});

describe('the rehearsal guards bite (rule 3)', () => {
  it('reports a docker call whose timeout was removed', () => {
    const mutated = script.replace('timeout "$DOCKER_TIMEOUT" docker network create "$NET"', 'docker network create "$NET"');
    expect(mutated).not.toEqual(script);
    expect(unboundedDockerCalls(mutated).join('\n')).toMatch(/docker network create/);
  });

  it('reports the script as it was before the fix, when no docker call was bounded', () => {
    const mutated = script.replace(/timeout "\$(?:DOCKER|BUILD|RUN)_TIMEOUT" /g, '');
    expect(mutated).not.toEqual(script);
    expect(unboundedDockerCalls(mutated).length).toBeGreaterThan(5);
  });

  it('reports a missing stage name and a missing failure attribution', () => {
    expect(namesFailingStage(script.replace(/FAILED in stage: %s/, 'nothing to see'))).toBe(false);
    expect(hasDeadlineWait(script.replace(/did not become ready within/, 'waited'))).toBe(false);
  });
});
