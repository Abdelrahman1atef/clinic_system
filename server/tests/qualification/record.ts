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

/**
 * The shapes this detects, and the boundary that matters: it reads **labels and formats**, not meaning. A credential that arrives as ordinary prose with
 * nothing naming it - a bare value in a sentence - is not detected, and neither is any shape not listed here. What it does cover is a check over every
 * field of the record, and the reason that is worth having is that a record leaves the building: quoted in a review, pasted into an issue, handed back by
 * whoever ran it, so a credential that reaches one has been disclosed and no later edit un-discloses it.
 *
 * The first version of this file filled the database header from `TEST_DATABASE_URL`, which in CI is `postgresql://postgres:<password>@...`: the record
 * would have carried the owner password into the document whose whole purpose is to be quoted.
 */
const SECRET_SHAPES: ReadonlyArray<{ what: string; pattern: RegExp }> = [
  { what: 'a URL that carries a username and a password', pattern: /:\/\/[^/\s@]+:[^@\s]+@/ },
  { what: 'an assignment to something named like a credential', pattern: /(password|passwd|secret|token|api[_-]?key|private[_-]?key)\s*[=:]\s*\S+/i },
  { what: 'a bearer token', pattern: /\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/i },
  { what: 'a JSON web token', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  // A PEM block names itself in its own armour, which is why it is a format rather than a label: the body is the key, and the line above it is the only
  // thing that says so.
  { what: 'a private key block', pattern: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/ },
];

/**
 * Which secret shape a piece of text holds, or `null`. It answers **what** was found and never **what it was**: an error message that quotes the credential
 * is the same disclosure one layer up, in a log this time.
 */
export const findSecret = (text: string): string | null => {
  for (const shape of SECRET_SHAPES) {
    if (shape.pattern.test(text)) return shape.what;
  }
  return null;
};

/** Every field that reaches the record, so the rule is held over the whole document rather than over the fields somebody remembered. */
const fieldsOf = (input: RecordInput): Array<{ where: string; text: string }> => {
  const fields = [
    { where: 'build.version', text: input.build.version },
    { where: 'build.commit', text: input.build.commit },
    { where: 'build.database', text: input.build.database },
    { where: 'ranAt', text: input.ranAt },
    { where: 'ranBy', text: input.ranBy },
  ];
  for (const one of input.rows) {
    fields.push({ where: `${one.id}.qualifies`, text: one.qualifies });
    fields.push({ where: `${one.id}.ran`, text: one.ran });
    fields.push({ where: `${one.id}.saw`, text: one.saw });
    if (one.needs !== null) fields.push({ where: `${one.id}.needs`, text: one.needs });
  }
  return fields;
};

/**
 * Refuses to render a record when any field matches one of the shapes above, naming the field and the shape and never the value. That is what it is: a
 * check over five labelled or self-describing shapes, not a proof that a document holds no secret - an unnamed value in prose passes it.
 */
export const assertNoSecrets = (input: RecordInput): void => {
  for (const field of fieldsOf(input)) {
    const found = findSecret(field.text);
    if (found !== null) throw new Error(`the qualification record would carry a secret in ${field.where}: ${found}`);
  }
};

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
  assertNoSecrets(input);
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
  // Rendered before anything is created: a refused record has to leave no directory behind, and a directory made for a record that was never written is the
  // half-applied state in miniature.
  const text = renderRecord(input);
  const directory = path.dirname(target);
  if (directory !== '' && !fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(target, text, 'utf8');
  return target;
};
