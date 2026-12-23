import { execFileSync } from 'child_process';
import path from 'path';

/**
 * WP-03 T061-03: the inventory in `manifest.md` is generated from the repository's pins, not retyped.
 *
 * The package's exit test says so, and until this file existed nothing checked it: `manifest-gen.mjs` prints the
 * tables from `archive-digest.ps1`, `native-stack.ps1`, `build-payload.ps1`, `.nvmrc`, `desktop/package.json` and
 * the two lockfiles, and a person pastes them into `manifest.md`. Move one pin and the document keeps the old
 * digest, silently - which is the same defect class as a pin that nothing verifies at all.
 *
 * The comparison lives in `manifest-check.mjs` beside the generator, so it is one implementation run two ways: as a
 * script anyone can run, and as this test in CI. The assertion is deliberately the whole of it - if the check grows
 * a second opinion about the manifest, that is a second manifest.
 */
const root = path.resolve(__dirname, '../../..');
const check = path.join(root, 'specs/079-hybrid-local-first/work-packages/wp-03/manifest-check.mjs');

describe('the WP-03 manifest is generated from the pins (T061-03)', () => {
  it('matches every table manifest-gen.mjs prints from the repository', () => {
    let failure = '';
    try {
      execFileSync(process.execPath, [check], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      const stderr = (error as { stderr?: string }).stderr;
      failure = stderr && stderr.trim() ? stderr : String(error);
    }
    expect(failure).toBe('');
  });
});
