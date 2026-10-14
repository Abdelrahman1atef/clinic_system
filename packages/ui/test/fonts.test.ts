import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const packageRoot = path.resolve(__dirname, '..');
const fontsCss = fs.readFileSync(path.join(packageRoot, 'styles/fonts.css'), 'utf8');

/** FR-004 / SC-005 (027 T030, now in the shared package): Cairo is self-hosted in exactly four weights and never fetched from a third party. */
describe('self-hosted Cairo', () => {
  it('declares exactly four @font-face rules with swap and the four weights', () => {
    const blocks = fontsCss.match(/@font-face\s*\{[^}]*\}/g) ?? [];
    expect(blocks).toHaveLength(4);
    for (const block of blocks) {
      expect(block).toMatch(/font-family:\s*'Cairo'/);
      expect(block).toMatch(/font-display:\s*swap/);
      expect(block).toMatch(/url\('\/fonts\/cairo\/Cairo-(Regular|Medium|SemiBold|Bold)\.ttf'\)/);
    }
    const weights = blocks.map((b) => Number(/font-weight:\s*(\d+)/.exec(b)?.[1])).sort();
    expect(weights).toEqual([400, 500, 600, 700]);
  });

  it('ships the four font files and the licence', () => {
    for (const f of ['Cairo-Regular.ttf', 'Cairo-Medium.ttf', 'Cairo-SemiBold.ttf', 'Cairo-Bold.ttf', 'OFL.txt']) {
      expect(fs.existsSync(path.join(packageRoot, 'fonts/cairo', f))).toBe(true);
    }
    expect(fs.readdirSync(path.join(packageRoot, 'fonts/cairo')).filter((f) => f.endsWith('.ttf'))).toHaveLength(4);
  });

  it('never references a third-party font service', () => {
    const files = [fontsCss, fs.readFileSync(path.join(packageRoot, 'styles/tokens.css'), 'utf8')];
    for (const content of files) {
      expect(content).not.toMatch(/googleapis|gstatic|IBM Plex|bootstrap/i);
    }
  });
});
