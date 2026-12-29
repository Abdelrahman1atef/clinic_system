import fs from 'fs';
import os from 'os';
import path from 'path';

import type { Row, RowState } from './rows';

/**
 * 079 (WP-21, T042/T043): the record a qualification run writes about itself.
 *
 * The same shape as the Windows harness's (`deploy/windows/qualify/qualify-clinic.ps1`), deliberately: one kind of evidence across the plan is worth more
 * than a better one for a single package, and a person comparing two records should not have to learn a second format.
 *
 * Two properties make a record quotable months later, and both are enforced here rather than remembered:
 *
 * - **the build is in the header.** A qualification row belongs to one version, commit and database, and a row without them is a claim about whatever
 *   happened to be deployed the day somebody ran it;
 * - **a row cannot say more than the run did.** The state, what was run and what was seen are written verbatim, and a blocked row carries what it needs -
 *   so the reader can tell an observation from an intention without trusting the author.
 */

export interface Build {
  /** The product version, from the package the suite ran against. */
  version: string;
  /** The commit, from the environment the run was given. */
  commit: string;
  /** The database the scenarios ran against: its name and, when it is known, its migration. */
  database: string;
}

export interface RecordInput {
  build: Build;
  rows: Row[];
  ranAt: string;
  ranBy: string;
}

export interface Summary {
  passed: number;
  failed: number;
  blocked: number;
}

export const summarise = (rows: readonly Row[]): Summary => {
  const summary: Summary = { passed: 0, failed: 0, blocked: 0 };
  for (const one of rows) {
    const state: RowState = one.state;
    summary[state] += 1;
  }
  return summary;
};

/** One markdown table cell: a pipe inside a sentence would split the row, and a newline would end it. */
const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export const renderRecord = (input: RecordInput): string => {
  const summary = summarise(input.rows);
  const lines: string[] = [];
  lines.push('# WP-21 qualification: T042 and T043');
  lines.push('');
  lines.push(`Written by \`server/tests/qualification\` on ${input.ranAt}, by ${input.ranBy}.`);
  lines.push('');
  lines.push('Every row ends **passed**, **failed** or **blocked**. A blocked row was not run and says what it needs; it is never counted as passed.');
  lines.push('');
  lines.push('## The build this record belongs to');
  lines.push('');
  lines.push('| | |');
  lines.push('|---|---|');
  lines.push(`| Version | ${cell(input.build.version)} |`);
  lines.push(`| Commit | ${cell(input.build.commit)} |`);
  lines.push(`| Database | ${cell(input.build.database)} |`);
  lines.push('');
  for (const task of ['T042', 'T043'] as const) {
    const title = task === 'T042'
      ? '## T042 - messaging, consent and webhook reconciliation'
      : '## T043 - e-invoice continuity and reporting';
    lines.push(title);
    lines.push('');
    lines.push('| Row | Qualifies | State | What was run | What it saw | Needs |');
    lines.push('|---|---|---|---|---|---|');
    for (const one of input.rows) {
      if (one.task !== task) continue;
      lines.push(`| ${one.id} | ${cell(one.qualifies)} | **${one.state}** | ${cell(one.ran)} | ${cell(one.saw)} | ${cell(one.needs ?? '-')} |`);
    }
    lines.push('');
  }
  lines.push('## What this run did not establish');
  lines.push('');
  lines.push(`Passed ${summary.passed}, failed ${summary.failed}, blocked ${summary.blocked}. A blocked row is a row somebody still has to do, and the record names what it needs rather than leaving it out.`);
  lines.push('');
  return lines.join('\n');
};

/**
 * Where the record goes: `QUALIFICATION_RECORD` when the run was told, the temporary directory otherwise. Not the repository: a suite that writes into the
 * tree leaves a file nobody asked for in every checkout, and the path is printed when it is written so the person who ran it can find it.
 */
export const recordPath = (): string => process.env.QUALIFICATION_RECORD ?? path.join(os.tmpdir(), 'kelancare-qualification-t042-t043.md');

export const writeRecord = (input: RecordInput, target: string = recordPath()): string => {
  const directory = path.dirname(target);
  if (directory !== '' && !fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(target, renderRecord(input), 'utf8');
  return target;
};
