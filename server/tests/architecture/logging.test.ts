import fs from 'fs';
import path from 'path';
import { LOG_EVENTS } from '../../src/shared/log/events';

/**
 * 029 US4 (FR-014, FR-015, FR-016, R7, R13): scans `server/src` (excluding `src/cli/`, which may use `console.*`
 * for an operator-facing CLI) for the shapes the playbook and the audit found leaking — direct console output,
 * interpolated log messages, request bodies/headers/queries or patient objects passed to the logger, and event
 * names that drift from the published catalogue.
 */
const srcDir = path.resolve(__dirname, '../../src');
const cliDir = path.join(srcDir, 'cli');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
  });

const rel = (file: string) => path.relative(srcDir, file).replace(/\\/g, '/');
const allFiles = walk(srcDir);
const files = allFiles.filter((f) => !f.startsWith(cliDir));
const contentsOf = (file: string) => fs.readFileSync(file, 'utf8');

/** Strips `//` and `/* … *\/` comments and string literals so a mention inside a comment/docstring never counts. */
const codeOnly = (content: string): string =>
  content
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/gm, ' ');

describe('logging architecture (FR-014, FR-015, FR-016)', () => {
  it('has no console.* in application code (FR-016)', () => {
    const offenders = files
      .filter((f) => !f.endsWith('logger.ts')) // config/logger.ts's own fallback, if any, never applies
      .filter((f) => /console\.(log|warn|error|info|debug)\(/.test(codeOnly(contentsOf(f))))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('calls logger.<level>(...) and logEvent(...) with a literal first string argument, never interpolated (FR-014)', () => {
    const offenders: string[] = [];
    // The first argument: a complete single- or double-quoted string (escaped quotes allowed inside), followed by
    // nothing but a comma or the closing paren — never a template literal, a variable or `a + b` concatenation.
    const literalCall = /\b(?:logger\.(?:error|warn|info|http|debug)|logEvent)\(\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\s*[,)]/g;
    const anyCall = /\b(?:logger\.(?:error|warn|info|http|debug)|logEvent)\(/g;
    for (const file of files) {
      const content = codeOnly(contentsOf(file));
      const total = [...content.matchAll(anyCall)].length;
      const literal = [...content.matchAll(literalCall)].length;
      if (literal < total) {
        // Pinpoint the offending call(s) by removing every literal-first-argument call and listing what remains.
        const withoutLiterals = content.replace(literalCall, 'logOK(');
        for (const m of withoutLiterals.matchAll(anyCall)) {
          offenders.push(`${rel(file)}: ${withoutLiterals.slice(m.index, m.index! + 100).replace(/\s+/g, ' ')}…`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('never passes a request body, headers or query object to the logger (FR-013, FR-015)', () => {
    const forbidden = /\b(body|req\.body|headers|req\.headers|query|req\.query)\s*[,:]/;
    const offenders: string[] = [];
    for (const file of files) {
      const content = codeOnly(contentsOf(file));
      const calls = content.matchAll(/\b(?:logger\.(?:error|warn|info|http|debug)|logEvent)\([^;]*?\{([\s\S]*?)\}\s*\)/g);
      for (const call of calls) {
        if (forbidden.test(call[1])) offenders.push(`${rel(file)}: ${call[0].slice(0, 80)}…`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('never passes a patient object or a `patient*` field other than `patient_id` to the logger (FR-015)', () => {
    // A bare `patient` object/spread, or a key named `patient…` that is not `patient_id`.
    const forbidden = /(?:^|[,{]\s*)(\.\.\.)?patient(?!_id\b)\w*\s*[,:}]/;
    const offenders: string[] = [];
    for (const file of files) {
      const content = codeOnly(contentsOf(file));
      const calls = content.matchAll(/\b(?:logger\.(?:error|warn|info|http|debug)|logEvent)\([^;]*?\{([\s\S]*?)\}\s*\)/g);
      for (const call of calls) {
        if (forbidden.test(call[1])) offenders.push(`${rel(file)}: ${call[0].slice(0, 80)}…`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('every logEvent(\'<name>\' …) name is in the catalogue', () => {
    const known = new Set(Object.keys(LOG_EVENTS));
    const offenders: string[] = [];
    for (const file of files) {
      const content = codeOnly(contentsOf(file));
      for (const m of content.matchAll(/\blogEvent\(\s*'([a-z0-9_.]+)'/g)) {
        if (!known.has(m[1])) offenders.push(`${rel(file)}: ${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('every catalogue name is used somewhere in application code', () => {
    const used = new Set<string>();
    for (const file of allFiles) {
      for (const m of codeOnly(contentsOf(file)).matchAll(/\blogEvent\(\s*'([a-z0-9_.]+)'/g)) used.add(m[1]);
    }
    const unused = Object.keys(LOG_EVENTS).filter((name) => !used.has(name));
    expect(unused).toEqual([]);
  });
});
