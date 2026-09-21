import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const srcDir = path.resolve(__dirname, '..');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });

const rel = (f: string) => path.relative(srcDir, f).replace(/\\/g, '/');

/** FR-015 / FR-016: one configured API client, no hard-coded backend addresses. */
describe('client architecture', () => {
  it('imports axios only inside api/client.ts', () => {
    const offenders = walk(srcDir)
      .filter((f) => rel(f) !== 'api/client.ts')
      .filter((f) => /from ['"]axios['"]/.test(fs.readFileSync(f, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('has no hard-coded backend address outside api/client.ts', () => {
    const offenders = walk(srcDir)
      .filter((f) => rel(f) !== 'api/client.ts')
      .filter((f) => /localhost:5000|\/api\/v1/.test(fs.readFileSync(f, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('never mutates axios.defaults', () => {
    const offenders = walk(srcDir).filter((f) => /axios\.defaults/.test(fs.readFileSync(f, 'utf8'))).map(rel);
    expect(offenders).toEqual([]);
  });
});
