/**
 * 079 (WP-06 slice 2): the fence, as the apply calls it.
 *
 * This file exists to have **one** answer to "is this clinic stopped", and it is the restore's answer, not a second one written for updates. `windowsWriters`
 * in `server/src/recovery/writers.ts` is what #1034 and #1041 built and proved: `sc.exe stop` is a request, so the state is polled until it reads
 * STOPPED, a service that is not installed holds no pool and counts as stopped, and a query that could not be answered refuses rather than being read
 * as "it is not running". The restore uses it before it renames a database under a live pool; the apply uses it before it replaces the files that
 * pool belongs to. The same wrong answer would hurt both, which is why there is one implementation and this file only decides how to report it.
 *
 * Off Windows there is no `sc.exe` and nothing to stop, so the answer is a refusal rather than a silent success: an apply that believes it stopped a
 * clinic it did not stop is the failure this fence exists to prevent.
 *
 * **What it establishes, and what it does not.** A green answer means every one of this machine's writer services answered STOPPED when asked, from
 * the machine that asked. That is all it means. It does **not** mean the clinic is stopped anywhere else, and in particular it does not mean a
 * former host cannot come back up and write alongside a replacement - the split-brain case. STOPPED is a fact about a service this check can reach;
 * a machine that is off, unplugged or on another desk answers nothing at all, and no stronger reading of this answer can cover it.
 *
 * A guarantee for that case needs its own proof, not a stronger reading of this one: a durable marker written where a returning host would have to
 * read it before it could serve - a promotion epoch in the database or on the shared data root, bumped by whoever promotes, and refused by a host
 * that finds it advanced past its own. That is a decision for the promotion work and is deliberately not built here; what this file does is refuse
 * to close the door on it, by saying in its own answer that the stop is local.
 */
import { spawnChild, type SpawnFn } from '../../recovery/exec';
import { windowsWriters } from '../../recovery/writers';

export type FenceOutcome = { code: 0 | 3; line: string };

export const fenceClinic = async (options: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; spawn?: SpawnFn } = {}): Promise<FenceOutcome> => {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') {
    return { code: 3, line: "STOPPED  the clinic's services can only be stopped on the machine that runs them, and this is not Windows: nothing was touched" };
  }
  const stopped = await windowsWriters({ spawn: options.spawn ?? spawnChild, env: options.env ?? process.env }).stop();
  return stopped.ok
    // "on this machine" is load-bearing, not modesty: the answer is about the services this check reached, and a caller must not read it as a
    // statement about a machine it cannot see.
    ? { code: 0, line: 'STOPPED  the clinic is stopped on this machine, and every service answered STOPPED' }
    : { code: 3, line: `STOPPED  the clinic could not be stopped, so nothing may be replaced: ${stopped.detail}` };
};

/**
 * The verb, with its own catch.
 *
 * A fence that throws would print a stack trace, and a stack trace is not a sentence a person at a clinic can act on (the same rule the gate follows for an
 * unexpected fault). Anything unexpected here is a refusal that names itself, because the one thing this command must never do is exit 0 without having
 * established that the clinic is stopped.
 */
export const fenceCommand = async (options: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; spawn?: SpawnFn } = {}): Promise<FenceOutcome> => {
  try {
    return await fenceClinic(options);
  } catch (error) {
    return { code: 3, line: `STOPPED  the fence could not finish: ${error instanceof Error ? error.message : String(error)}` };
  }
};
