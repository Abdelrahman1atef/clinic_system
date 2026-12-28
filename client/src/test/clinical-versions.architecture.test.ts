import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Audit CLN-04 / C4-27 (MVP v1.61.1 §9 rule 29), as 079 reshaped it: the guarded routes REFUSE a save that names no version (428), and the
 * protection still rests on the web client always sending `expected_updated_at`. Every call of the clinical write helpers below, outside the tests,
 * must name the version - in its arguments or in the lines that build them. A new form that skips it fails here instead of answering 428 in the
 * user's face. 079 added the two surfaces that became required with it: the invoice save and the dental chart settings (whose version column is
 * `last_updated_at`, not `updated_at`).
 */
const WRITE_CALLS = [
  'patientsApi.update(',
  'encountersApi.update(',
  'encountersApi.updateFollowUp(',
  'encountersApi.updateDiagnosis(',
  'encountersApi.updateProcedure(',
  'dentalApi.updateTooth(',
  'dentalApi.updateChart(',
  'treatmentPlansApi.update(',
  'invoicesApi.update(',
  'intakeApi.saveForAppointment(',
  'intakeApi.saveForEncounter(',
];
const MARKERS = ['expected_updated_at', 'version()', 'versionOf('];
const CONTEXT_LINES = 30;

const srcDir = path.resolve(__dirname, '..');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : files(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });

/** The text of a call from its opening parenthesis to the matching one. */
const argumentsOf = (source: string, openAt: number): string => {
  let depth = 0;
  for (let i = openAt; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(openAt, i + 1);
    }
  }
  return source.slice(openAt);
};

describe('clinical writes name the version they were made at (CLN-04)', () => {
  const offenders: string[] = [];
  let calls = 0;
  for (const file of files(srcDir)) {
    const source = fs.readFileSync(file, 'utf8');
    for (const call of WRITE_CALLS) {
      let from = 0;
      for (;;) {
        const at = source.indexOf(call, from);
        if (at === -1) break;
        from = at + call.length;
        // A definition (`export const update = ...`) is not a call; a call is preceded by an expression, never by `const x =` at the helper's own file.
        calls += 1;
        const args = argumentsOf(source, at + call.length - 1);
        const before = source.slice(0, at).split('\n').slice(-CONTEXT_LINES).join('\n');
        const text = `${before}\n${args}`;
        if (!MARKERS.some((marker) => text.includes(marker))) offenders.push(`${path.relative(srcDir, file)}: ${call}`);
      }
    }
  }

  it('finds the helper calls it guards', () => {
    expect(calls).toBeGreaterThanOrEqual(12);
  });

  it('every call outside the tests passes expected_updated_at (or builds it just before)', () => {
    expect(offenders).toEqual([]);
  });
});
