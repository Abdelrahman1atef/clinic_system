import fs from 'fs';
import path from 'path';

/**
 * 2026-12-16: the pull request proves the matrix in `ci.yml`; the jobs a pull request cannot do - the backup drill, `publish`
 * and the scheduled sweep - run on the merged tree in `ci-main.yml`. Three tests pinned a publish property by reading
 * `ci.yml` by name, so the day the job moved they went red over a property that still held. Finding the workflow by the job it
 * declares keeps the assertion pointed at the job; `workflowDeclaring` throws when none or several declare it, so a property
 * that stopped being tested is a red test rather than a pass over an empty string.
 */
const dir = path.resolve(__dirname, '../../../.github/workflows');

export const workflowNames = (): string[] =>
  fs.readdirSync(dir).filter((name) => name.endsWith('.yml') || name.endsWith('.yaml')).sort();

export const workflowText = (name: string): string => fs.readFileSync(path.join(dir, name), 'utf8');

export const workflowDeclaring = (job: string): { name: string; text: string } => {
  const hits = workflowNames()
    .map((name) => ({ name, text: workflowText(name) }))
    .filter((w) => new RegExp(`^  ${job}:`, 'm').test(w.text));
  if (hits.length !== 1) {
    throw new Error(
      `expected exactly one workflow to declare the \`${job}\` job, found ${hits.length}: ${hits.map((h) => h.name).join(', ') || 'none'}`,
    );
  }
  return hits[0];
};
