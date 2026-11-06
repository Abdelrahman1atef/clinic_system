import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Audit T2-8 (MVP §21 Appt-8, optimistic locking): the server compares the `updated_at` a client sends with the appointment's, and skips the check when
 * none is sent (the spec reads "when sent"). The web client must therefore ALWAYS send it, or an edit made from a stale screen overwrites a newer one
 * without a 409. This holds every edit path to it: `PUT /appointments/:id` is reached only through `appointmentsApi.update`, and every call of that
 * function in the app passes `updated_at`. A new call without it fails here.
 */
const srcDir = path.resolve(__dirname, '..');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });

const rel = (f: string) => path.relative(srcDir, f).replace(/\\/g, '/');

/** The text of each `appointmentsApi.update(...)` call (up to its closing parenthesis). */
const updateCalls = (text: string): string[] => {
  const calls: string[] = [];
  const marker = 'appointmentsApi.update(';
  for (let at = text.indexOf(marker); at !== -1; at = text.indexOf(marker, at + marker.length)) {
    let depth = 0;
    let end = at + marker.length - 1;
    for (; end < text.length; end += 1) {
      if (text[end] === '(') depth += 1;
      if (text[end] === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    calls.push(text.slice(at, end + 1));
  }
  return calls;
};

describe('every appointment edit sends updated_at (audit T2-8)', () => {
  const files = walk(srcDir);

  it('reaches PUT /appointments/:id only through api/appointments.ts update()', () => {
    const putters = files
      .filter((f) => /api\.put[^(]*\(\s*`\/appointments\/\$\{[^}]+\}`/.test(fs.readFileSync(f, 'utf8')))
      .map(rel);
    expect(putters).toEqual(['api/appointments.ts']);
    const source = fs.readFileSync(path.join(srcDir, 'api/appointments.ts'), 'utf8');
    expect(source.match(/api\.put<Appointment>\(`\/appointments\/\$\{id\}`/g)).toHaveLength(1);
  });

  it('passes updated_at in every call of appointmentsApi.update in the app', () => {
    const offenders: string[] = [];
    let calls = 0;
    for (const file of files) {
      for (const call of updateCalls(fs.readFileSync(file, 'utf8'))) {
        calls += 1;
        if (!/\bupdated_at\s*:/.test(call)) offenders.push(`${rel(file)}: ${call.replace(/\s+/g, ' ').slice(0, 120)}`);
      }
    }
    expect(calls).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it('the update() input type keeps updated_at, so the screen can send it', () => {
    const source = fs.readFileSync(path.join(srcDir, 'api/appointments.ts'), 'utf8');
    expect(source).toMatch(/export const update = async \(id: string, input: [^)]*updated_at\?: string/);
  });
});
