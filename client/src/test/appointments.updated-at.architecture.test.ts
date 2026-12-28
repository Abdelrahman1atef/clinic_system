import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Audit T2-8 (MVP §21 Appt-8, optimistic locking), as 079 reshaped it: the server compares the `expected_updated_at` a client sends with the
 * appointment's, and REFUSES a save that names none (428) - the appointment used to be the one surface that read `updated_at` and skipped the check
 * when it was absent, so a client written against the other eight sent the wrong field and got a 200. The web client must therefore always send
 * `expected_updated_at`. This holds every edit path to it: `PUT /appointments/:id` is reached only through `appointmentsApi.update`, and every call
 * of that function in the app passes it. A new call without it fails here.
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

describe('every appointment edit names the version it read (audit T2-8)', () => {
  const files = walk(srcDir);

  it('reaches PUT /appointments/:id only through api/appointments.ts update()', () => {
    const putters = files
      .filter((f) => /api\.put[^(]*\(\s*`\/appointments\/\$\{[^}]+\}`/.test(fs.readFileSync(f, 'utf8')))
      .map(rel);
    expect(putters).toEqual(['api/appointments.ts']);
    const source = fs.readFileSync(path.join(srcDir, 'api/appointments.ts'), 'utf8');
    expect(source.match(/api\.put<Appointment>\(`\/appointments\/\$\{id\}`/g)).toHaveLength(1);
  });

  it('passes expected_updated_at in every call of appointmentsApi.update in the app', () => {
    const offenders: string[] = [];
    let calls = 0;
    for (const file of files) {
      for (const call of updateCalls(fs.readFileSync(file, 'utf8'))) {
        calls += 1;
        if (!/\bexpected_updated_at\s*:/.test(call)) offenders.push(`${rel(file)}: ${call.replace(/\s+/g, ' ').slice(0, 120)}`);
      }
    }
    expect(calls).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it('the update() input type keeps expected_updated_at, so the screen can send it', () => {
    const source = fs.readFileSync(path.join(srcDir, 'api/appointments.ts'), 'utf8');
    expect(source).toMatch(/export const update = async \(id: string, input: [^)]*expected_updated_at\?: string/);
  });
});
