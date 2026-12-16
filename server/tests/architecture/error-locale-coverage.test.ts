/**
 * 079 (#129, #132): every error code the server can throw has a message in both catalogues.
 *
 * Why this exists: `utils/response.ts` used to translate an error key with `defaultValue: key`, so a key the catalogue did
 * not have reached the screen as the code itself. A dentist was shown `accounting.book_not_activated` - 72 codes were in
 * that state, all of them refusals a real user can hit. The fallback in `translate` now keeps a raw code off the screen,
 * but a generic sentence is not the same as a message that says what to do, so the catalogue is held complete here.
 *
 * The codes are read out of the source rather than listed: a list would be one more thing to remember to update, and the
 * point is that a new code cannot ship without a message. If a code is deliberately not user-facing, add it to
 * `INTERNAL_ONLY` with the reason in the same line - an omission then has to be written down to pass.
 */
import fs from 'node:fs';
import path from 'node:path';

const serverRoot = path.resolve(__dirname, '../..');
const localesDir = path.join(serverRoot, 'src/config/locales');

const sourceFiles: string[] = [];
const walk = (dir: string): void => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.ts') && !entry.name.includes('.test.')) sourceFiles.push(full);
  }
};
walk(path.join(serverRoot, 'src'));

/**
 * Every way a code reaches `errorResponse` -> `translate`:
 * `conflict('x')`, `notFound('x')`, `forbidden('x')`, `badRequest('x')`, `unauthorized('x')`, `refuse('x')`,
 * `msg('x', 'field')` (the key is the first argument), `new AppError(409, 'x')`, and
 * `fieldError('field', 'x')` (the key is the second argument - its own alternative, or it would read the field name).
 */
const THROWN = /(?:conflict|notFound|forbidden|badRequest|unauthorized|refuse|msg)\(\s*'([^']+)'|new AppError\(\s*\d+\s*,\s*'([^']+)'|\bfieldError\s*\(\s*'[^']*'\s*,\s*'([^']+)'/g;

/**
 * What a message key looks like: lowercase, dotted or underscored. The same helpers are also called with a finished English
 * sentence in the CLI scripts (`refuse('Snapshot refused: APP_ENV=production')`), which is printed straight to the operator
 * and never goes through `translate`, so those are not keys and are counted separately below rather than asserted.
 */
const CODE_SHAPE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;

const codes = new Set<string>();
const proseRefusals = new Set<string>();
for (const file of sourceFiles) {
  for (const match of fs.readFileSync(file, 'utf8').matchAll(THROWN)) {
    const candidate = match[1] || match[2] || match[3];
    if (!candidate) continue;
    (CODE_SHAPE.test(candidate) ? codes : proseRefusals).add(candidate);
  }
}

/**
 * Codes that deliberately have no sentence, each with its reason. Empty today: all 573 thrown codes are user-facing
 * enough to deserve one, and the 72 that were missing were filled rather than excused.
 */
const INTERNAL_ONLY: readonly string[] = [];

const readCatalogue = (language: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(localesDir, language, 'translation.json'), 'utf8')) as Record<string, unknown>;

const hasMessage = (catalogue: Record<string, unknown>, code: string): boolean => {
  let node: unknown = catalogue;
  for (const part of code.split('.')) {
    if (typeof node !== 'object' || node === null || !(part in (node as Record<string, unknown>))) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' && node.trim().length > 0;
};

describe('every error code the server throws has a message in both catalogues', () => {
  it('reads the codes out of the source rather than trusting an empty list', () => {
    // If the extractor ever stops matching (a helper renamed, quotes changed) every check below would pass by checking
    // nothing. The floor is the count at the time this test was written (635), minus room for refusals that are removed.
    expect(codes.size).toBeGreaterThan(600);
    // The helpers are also used with finished sentences in the CLI scripts; if that ever became the only thing matched,
    // the line above would fail first. This keeps the split visible.
    expect(proseRefusals.size).toBeGreaterThan(0);
  });

  it('the internal-only list names codes that are really thrown', () => {
    expect(INTERNAL_ONLY.filter((code) => !codes.has(code))).toEqual([]);
  });

  for (const language of ['en', 'ar']) {
    it(`${language}: no thrown code is missing its message`, () => {
      const catalogue = readCatalogue(language);
      const missing = [...codes].filter((code) => !INTERNAL_ONLY.includes(code) && !hasMessage(catalogue, code)).sort();
      expect(missing).toEqual([]);
    });
  }
});
