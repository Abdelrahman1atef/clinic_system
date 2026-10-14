import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const clientRoot = path.resolve(__dirname, '../..');
const indexHtml = fs.readFileSync(path.join(clientRoot, 'index.html'), 'utf8');

/**
 * FR-004 / SC-005: Cairo is self-hosted. 027: the four @font-face rules and the font files live in `@clinic/ui`
 * (tested there); the app serves the copy made by `copy-ui-assets` and preloads the two weights the first paint needs.
 */
describe('self-hosted Cairo in the app', () => {
  it('preloads Regular and Bold from the application origin', () => {
    expect(indexHtml).toMatch(/rel="preload"[^>]*href="\/fonts\/cairo\/Cairo-Regular\.ttf"/);
    expect(indexHtml).toMatch(/rel="preload"[^>]*href="\/fonts\/cairo\/Cairo-Bold\.ttf"/);
  });

  it('never references a third-party font service', () => {
    expect(indexHtml).not.toMatch(/googleapis|gstatic|IBM Plex|bootstrap/i);
  });
});
