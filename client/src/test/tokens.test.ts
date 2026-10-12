import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { checkTokensOnly } from '@clinic/ui/test-kit';

/**
 * SC-003: styling goes through design tokens only. Raw colours, arbitrary colour/shadow/radius utilities and Tailwind's
 * default palette classes are forbidden in the app's components, layout and pages. 027: the rules and the token
 * definitions live in the shared package (`@clinic/ui`), which scans its own kit; this scan covers the app's source.
 */
describe('token-only styling (SC-003)', () => {
  const { scanned, offenders } = checkTokensOnly(path.resolve(__dirname, '..'));

  it('scans the components, layout and pages', () => {
    expect(scanned).toBeGreaterThan(0);
  });

  it('uses no raw colours, arbitrary colour utilities or default palette classes', () => {
    expect(offenders).toEqual([]);
  });
});
