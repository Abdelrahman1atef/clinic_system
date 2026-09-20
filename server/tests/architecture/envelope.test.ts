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
    if (relative === 'utils/response.ts') continue;
    const content = fs.readFileSync(file, 'utf8');
    for (const pattern of [/\bres\.json\(/, /\bres\.send\(/, /\bres\.status\(/, /\bres\.sendStatus\(/]) {
      if (pattern.test(content)) offenders.push(`${relative}: ${pattern.source}`);
    }
  }

  it('has no raw res.json / res.send / res.status outside utils/response.ts', () => {
    expect(offenders).toEqual([]);
  });
});
