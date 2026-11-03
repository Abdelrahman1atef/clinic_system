import fs from 'fs';
import path from 'path';

/**
 * F1 (audit C3-19): two historical fixes had no guard against the next copy of the mistake.
 *   - A7-01: every `multer(` instance refuses bracketed field names (`MULTIPART_FIELD_LIMITS`), or one crafted field name freezes the API.
 *   - F1 (2026-10 review): every CSV the application writes passes `guardFormulas: true`, or a cell starting with `=` runs in a spreadsheet.
 * Both are read from the source: a new `multer(` or `toCsv(` call that forgets its option fails here, whichever module adds it.
 */
const srcDir = path.resolve(__dirname, '../../src');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
  });
const rel = (file: string) => path.relative(srcDir, file).replace(/\\/g, '/');
const files = walk(srcDir);

/** The text between the parentheses of every call `name(` in `source` (strings, template literals and comments are skipped over). */
export const callsOf = (source: string, name: string): string[] => {
  const calls: string[] = [];
  const opener = new RegExp(`(^|[^\\w.$])${name}\\(`, 'g');
  for (let found = opener.exec(source); found; found = opener.exec(source)) {
    // not a declaration: `const toCsv = (` / `function toCsv(` / `export const toCsv`
    const before = source.slice(Math.max(0, found.index - 24), found.index + found[1].length);
    if (/(function|const|let)\s*$/.test(before)) continue;
    let depth = 1;
    let i = found.index + found[0].length;
    const start = i;
    while (i < source.length && depth > 0) {
      const ch = source[i];
      if (ch === '/' && source[i + 1] === '/') i = source.indexOf('\n', i) === -1 ? source.length : source.indexOf('\n', i);
      else if (ch === '/' && source[i + 1] === '*') i = source.indexOf('*/', i + 2) + 1;
      else if (ch === "'" || ch === '"' || ch === '`') {
        const quote = ch;
        i += 1;
        while (i < source.length && source[i] !== quote) i += source[i] === '\\' ? 2 : 1;
      } else if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      i += 1;
    }
    calls.push(source.slice(start, i - 1));
  }
  return calls;
};

const callsInSource = (name: string): { file: string; args: string }[] =>
  files.flatMap((file) => callsOf(fs.readFileSync(file, 'utf8'), name).map((args) => ({ file: rel(file), args })));

describe('the call scanner', () => {
  it('reads a multi-line call with nested parentheses and strings, and skips declarations', () => {
    const source = [
      'export const toCsv = (rows: unknown[]) => rows;',
      "const a = toCsv(rows.map((r) => ({ x: r.x })), { headers, note: ')' });",
      'const b = toCsv(',
      '  rows.map((r) => fn(r)),',
      '  { guardFormulas: true }',
      ');',
    ].join('\n');
    const calls = callsOf(source, 'toCsv');
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("note: ')'");
    expect(calls[0]).not.toContain('guardFormulas');
    expect(calls[1]).toContain('guardFormulas: true');
  });
});

describe('C3-19 / A7-01 — every multer instance refuses bracketed field names', () => {
  const instances = callsInSource('multer');

  it('finds the three upload instances (documents, images, clinical-exchange import)', () => {
    expect(instances.map((c) => c.file).sort()).toEqual(['modules/clinical-exchange/clinical-exchange.upload.ts', 'modules/document/document.upload.ts', 'shared/images.ts']);
  });

  it('spreads MULTIPART_FIELD_LIMITS into the limits of each', () => {
    const offenders = instances.filter((c) => !/\.\.\.MULTIPART_FIELD_LIMITS/.test(c.args)).map((c) => c.file);
    expect(offenders).toEqual([]);
  });
});

describe('C3-19 / F1 — every CSV the application writes guards formulas', () => {
  // The definition and its two re-exports are not callers.
  const callers = callsInSource('toCsv');

  it('finds every export (clinical exchange, reports, segments, patient import, tenant export, console exports)', () => {
    const modules = new Set(callers.map((c) => c.file.split('/')[1]));
    for (const expected of ['clinical-exchange', 'report', 'segment', 'patient-import', 'tenant-export', 'lead', 'platform-audit', 'platform-billing', 'platform-tenant']) {
      expect([...modules]).toContain(expected);
    }
  });

  it('passes guardFormulas: true in each call', () => {
    const offenders = callers.filter((c) => !/guardFormulas:\s*true/.test(c.args)).map((c) => c.file);
    expect(offenders).toEqual([]);
  });

  it('keeps both clinical-exchange exports guarded (the 2026-10 review F1)', () => {
    const exchange = callers.filter((c) => c.file === 'modules/clinical-exchange/clinical-exchange.service.ts');
    expect(exchange).toHaveLength(2);
    expect(exchange.every((c) => /guardFormulas:\s*true/.test(c.args))).toBe(true);
  });
});
