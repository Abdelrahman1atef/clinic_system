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
 * 2. every docker invocation is bounded by `timeout` — a daemon that stops answering fails that call instead of the job.
 *    Since #341 the build runs through `deploy/backup/lib/build-retry.sh`, so the bound is one step away from the word
 *    `docker`: the library function that wraps `"$@"` in `timeout "$bound"` counts as the bound, and the classifier reads
 *    that function out of the library rather than trusting its name. Removing the bound there is reported (see the
 *    mutation below), because an exemption for the call site would leave the guard blind to the one thing it exists for;
 * 3. the EXIT trap prints the stage that failed, so a `set -e` abort is attributed rather than silent;
 * 4. the readiness waits poll a deadline and fail the stage by name (a bounded call inside an unbounded loop would still
 *    spend an hour, sixty attempts at a time).
 *
 * Engineering rule 3 (prove every gate is a gate): each classifier below is run over a mutated copy
 * of the real script with the protection removed, and must report the violation.
 */
const SCRIPT = path.resolve(__dirname, '../../../deploy/backup/rehearse-local.sh');
const LIBRARY = path.resolve(__dirname, '../../../deploy/backup/lib/build-retry.sh');
const script = fs.readFileSync(SCRIPT, 'utf8');
const library = fs.readFileSync(LIBRARY, 'utf8');
const lines = script.split('\n');

/**
 * The functions in the library that run whatever they were handed under a `timeout` whose command word is `"$@"`. The
 * name is read out of the body rather than assumed: a function called `build_with_stall_retry` that stopped bounding its
 * arguments is exactly the regression this file has to catch, and it cannot catch it by trusting the name.
 */
const boundingFunctions = (libraryText: string): string[] => {
  const names: string[] = [];
  for (const match of libraryText.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\(\)\s*\{([\s\S]*?)\n\}/g)) {
    if (/timeout\s+"\$bound"\s+"\$@"/.test(match[2])) names.push(match[1]);
  }
  return names;
};

/** A docker call handed to one of those functions is bounded by it. */
const boundedThroughFunction = (line: string, functions: readonly string[]): boolean =>
  functions.some((name) => new RegExp(`(?:^|[;&|]\\s*|\\s)${name}\\s`).test(line));

/**
 * A line that runs docker: any line carrying the command word outside a comment. The script's own PASS/FAIL messages are
 * worded so they do not contain it, deliberately - a prefix exclusion here (`echo`, `pass`, `printf`, `failed`) was a hole,
 * because `echo "checking the daemon" && docker ps` is an unbounded call on a line that starts with `echo`.
 */
const runsDocker = (line: string) => !line.trimStart().startsWith('#') && /\bdocker\b/.test(line);

/**
 * Docker invocations with no `timeout "$LIMIT"` in front of them, and not handed to a function that applies one.
 *
 * The command word can sit on a continuation line whose function name is a line above it - that is exactly the shape #341
 * gave the build - so what has to name the bounding function is the logical command, from its first line through this one,
 * not this line alone.
 */
const unboundedDockerCalls = (text: string, functions: readonly string[] = []): string[] => {
  const all = text.split('\n');
  const found: string[] = [];
  all.forEach((line, index) => {
    if (!runsDocker(line)) return;
    let start = index;
    while (start > 0 && all[start - 1].trimEnd().endsWith('\\')) start -= 1;
    const logical = all.slice(start, index + 1).join(' ');
    for (const match of line.matchAll(/\bdocker\b/g)) {
      const prefix = line.slice(0, match.index);
      const boundedHere = /timeout\s+"?\$?[A-Za-z_][A-Za-z0-9_]*"?\s*$/.test(prefix);
      if (!boundedHere && !boundedThroughFunction(logical, functions)) found.push(`${index + 1}: ${line.trim()}`);
    }
  });
  return found;
};

/** The three limits, as the script defaults them. */
const LIMITS = ['DOCKER_TIMEOUT', 'BUILD_TIMEOUT', 'RUN_TIMEOUT'];
const defaultOf = (text: string, name: string): number | null => {
  const match = text.match(new RegExp(`${name}="\\$\\{REHEARSAL_[A-Z_]+:-([0-9]+)\\}"`));
  return match ? Number(match[1]) : null;
};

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

  it('bounds every docker call with a timeout, directly or through the library that wraps "$@"', () => {
    expect(boundingFunctions(library)).toEqual(['build_with_stall_retry']);
    expect(unboundedDockerCalls(script, boundingFunctions(library))).toEqual([]);
  });

  // `timeout 0` is the shell's documented way of saying "no limit", not an error, so a bound of zero is the incident again.
  it('defaults each limit to a positive number of seconds', () => {
    for (const name of LIMITS) {
      expect({ name, default: defaultOf(script, name) }).toEqual({ name, default: expect.any(Number) });
      expect(defaultOf(script, name)!).toBeGreaterThan(0);
    }
  });

  it('bites: a zero limit is reported', () => {
    expect(defaultOf(script.replace('${REHEARSAL_DOCKER_TIMEOUT:-120}', '${REHEARSAL_DOCKER_TIMEOUT:-0}'), 'DOCKER_TIMEOUT')).toBe(0);
    expect(defaultOf(script, 'DOCKER_TIMEOUT')!).toBeGreaterThan(0);
  });

  it('polls readiness to a deadline instead of waiting on a fixed sleep', () => {
    expect(hasDeadlineWait(script)).toBe(true);
  });

  it('names the failing stage on the way out', () => {
    expect(namesFailingStage(script)).toBe(true);
  });
});

describe('the rehearsal guards bite (rule 3)', () => {
  it('reports a docker call hidden behind an echo on the same line', () => {
    const mutated = script.replace('timeout "$DOCKER_TIMEOUT" docker network create "$NET" >/dev/null', 'echo "checking the daemon" && docker ps >/dev/null');
    expect(mutated).not.toEqual(script);
    expect(unboundedDockerCalls(mutated).join('\n')).toMatch(/docker ps/);
  });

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

  it('reports the library losing the bound it applies to the docker call it is handed', () => {
    const mutatedLibrary = library.split('timeout "$bound" "$@"').join('"$@"');
    expect(mutatedLibrary).not.toEqual(library);
    // Nothing in the library bounds its arguments any more, so the call site is unbounded again and must be reported.
    expect(boundingFunctions(mutatedLibrary)).toEqual([]);
    expect(unboundedDockerCalls(script, boundingFunctions(mutatedLibrary)).join('\n')).toMatch(/docker build -q -f deploy\/backup\/Dockerfile/);
    // And the library as it stands does bound it, so the same classifier is quiet about the same line.
    expect(unboundedDockerCalls(script, boundingFunctions(library))).toEqual([]);
  });

  it('reports the bound moving off "$@" inside the library, which would bound the wrong thing', () => {
    const mutatedLibrary = library.split('timeout "$bound" "$@"').join('timeout "$bound" docker ps');
    expect(boundingFunctions(mutatedLibrary)).toEqual([]);
    expect(unboundedDockerCalls(script, boundingFunctions(mutatedLibrary)).join('\n')).toMatch(/docker build -q -f deploy\/backup\/Dockerfile/);
  });

  it('reports a missing stage name and a missing failure attribution', () => {
    expect(namesFailingStage(script.replace(/FAILED in stage: %s/, 'nothing to see'))).toBe(false);
    expect(hasDeadlineWait(script.replace(/did not become ready within/, 'waited'))).toBe(false);
  });
});
