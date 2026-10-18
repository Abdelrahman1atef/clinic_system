import fs from 'fs';
import path from 'path';

const srcDir = path.resolve(__dirname, '../../src');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
  });

const rel = (file: string) => path.relative(srcDir, file).replace(/\\/g, '/');

describe('every response goes through utils/response.ts (FR-006, constitution V)', () => {
  const offenders: string[] = [];

  for (const file of walk(srcDir)) {
    const relative = rel(file);
    // 029: src/cli/log-drill.ts's `res` is a fetch Response (the platform route, the Loki query) — never an
    // Express response, so it is never a candidate for the envelope at all.
    if (relative === 'utils/response.ts' || relative.startsWith('cli/')) continue;
    const content = fs.readFileSync(file, 'utf8');
    for (const pattern of [/\bres\.json\(/, /\bres\.send\(/, /\bres\.status\(/, /\bres\.sendStatus\(/]) {
      if (pattern.test(content)) offenders.push(`${relative}: ${pattern.source}`);
    }
  }

  it('has no raw res.json / res.send / res.status outside utils/response.ts', () => {
    expect(offenders).toEqual([]);
  });
});

describe('validators carry translation keys, not English text (FR-020)', () => {
  it('has no .withMessage(<string literal>) in validators or shared validation', () => {
    const files = walk(srcDir).filter((f) => /\.validator\.ts$|shared\/validation\.ts$/.test(f));
    const offenders = files.filter((f) => /withMessage\(\s*['"`]/.test(fs.readFileSync(f, 'utf8'))).map(rel);
    expect(offenders).toEqual([]);
  });
});