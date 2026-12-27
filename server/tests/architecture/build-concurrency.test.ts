import fs from 'fs';
import path from 'path';
import { workflowNames, workflowText } from './workflows';

/**
 * 079 (#421). `windows-installer.yml` builds the setup a clinic installs, and on 2026-12-22 it cancelled run 51078146756 twenty minutes into the
 * payload step because a second `workflow_dispatch` was queued on the same ref. Nothing failed: `concurrency: cancel-in-progress: true` on
 * `windows-installer-${{ github.ref }}` makes the next build kill the one in flight, and two dispatches on the same ref is a normal thing for us to do.
 *
 * The rule is per workflow, and it is a decision rather than an accident: the other three cancel, because their answers go stale when a newer head
 * lands, and this one queues, because a finished artifact of the previous master is still a valid thing to hand a clinic while a cancelled run is
 * nothing at all. Both halves are asserted here, so a copy of the old block into this file - or a well-meaning "make them consistent" edit - goes red
 * instead of silently costing somebody's build.
 *
 * #560: the artifact is what a dispatch is for. On a pull request the installer cancels like the others: a run for a head the branch has replaced
 * holds a runner to answer about code nobody will merge, and three of those were queued ahead of live heads on 2026-12-23.
 */
const yaml = require('js-yaml') as { safeLoad: (text: string) => unknown };
const dir = path.resolve(__dirname, '../../../.github/workflows');

type Concurrency = { group?: string; 'cancel-in-progress'?: boolean | string };

const concurrencyOf = (name: string): Concurrency => {
  const text = fs.readFileSync(path.join(dir, name), 'utf8');
  const parsed = yaml.safeLoad(text) as { concurrency?: Concurrency } | null;
  if (!parsed || typeof parsed !== 'object') throw new Error(`${name} did not parse as a workflow`);
  if (!parsed.concurrency) throw new Error(`${name} declares no concurrency block`);
  return parsed.concurrency;
};

const ON_PULL_REQUESTS_ONLY = "${{ github.event_name == 'pull_request' }}";

describe('the installer build queues, the proofs cancel (#421)', () => {
  it('does not cancel a running installer build when another dispatch starts', () => {
    const concurrency = concurrencyOf('windows-installer.yml');
    // Written out, not an absent key: an absent key reads as "someone deleted a line" to the next person, and the comment above it says why.
    expect(concurrency['cancel-in-progress']).toBe(ON_PULL_REQUESTS_ONLY);
    expect(concurrency.group).toBe('windows-installer-${{ github.ref }}');
  });

  it('says why, in the file, next to the key', () => {
    const text = fs.readFileSync(path.join(dir, 'windows-installer.yml'), 'utf8');
    const block = text.slice(Math.max(0, text.indexOf('concurrency:') - 900), text.indexOf('concurrency:'));
    expect(block).toMatch(/#421/);
    expect(block).toMatch(/queues behind it/);
  });

  it('lets a new head cancel the run it replaced, in every workflow a pull request starts (#560)', () => {
    const started = workflowNames().filter((name) => {
      const { on } = yaml.safeLoad(workflowText(name)) as { on?: Record<string, unknown> };
      return on !== undefined && 'pull_request' in on;
    });
    expect(started).toEqual(expect.arrayContaining(['ci.yml', 'windows-native.yml', 'windows-setup.yml', 'windows-recovery.yml', 'wp03-manifest.yml']));
    const keeping = started.filter((name) => {
      const { group, 'cancel-in-progress': cancel } = concurrencyOf(name);
      return !group?.includes('${{ github.ref }}') || (cancel !== true && cancel !== ON_PULL_REQUESTS_ONLY);
    });
    // `ci-main.yml` runs the backup rehearsal on some pull requests and never cancels it. It is the one left in #560.
    expect(keeping).toEqual(['ci-main.yml']);
  });
});
