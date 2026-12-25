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
 * Every way a code reaches `errorResponse` -> `translate`, as one pattern per family. They are kept apart on purpose: a
 * total count absorbs the loss of one family (removing `msg` from the union still left 601 codes, above a floor of 600),
 * while an emptied family fails its own check by name.
 */
const FAMILIES: { name: string; pattern: RegExp }[] = [
  { name: 'the throw helpers (conflict/notFound/forbidden/badRequest/unauthorized/refuse)', pattern: /(?:conflict|notFound|forbidden|badRequest|unauthorized|refuse)\(\s*'([^']+)'/g },
  { name: 'msg(key, field)', pattern: /\bmsg\(\s*'([^']+)'/g },
  // The key is the second argument here; its own alternative, or it would read the field name.
  { name: 'fieldError(field, key)', pattern: /\bfieldError\s*\(\s*'[^']*'\s*,\s*'([^']+)'/g },
  { name: 'new AppError(status, key)', pattern: /new AppError\(\s*\d+\s*,\s*'([^']+)'/g },
  // The one family that bypasses all of the above: a controller answering `errorResponse(res, status, 'key')` itself. Fifteen
  // codes were reachable only this way and one of them - errors.backup_service_unavailable, from backup.controller.ts - had no
  // message in either catalogue, so a clinic whose backup service was down read a generic sentence. It is read here so the next
  // one cannot ship the same way.
  { name: 'errorResponse(res, status, key)', pattern: /errorResponse\(\s*res\s*,\s*\d+\s*,\s*'([^']+)'/g },
];

/**
 * What a message key looks like: lowercase, dotted or underscored. The same helpers are also called with a finished English
 * sentence in the CLI scripts (`refuse('Snapshot refused: APP_ENV=production')`), which is printed straight to the operator
 * and never goes through `translate`, so those are not keys and are counted separately below rather than asserted.
 */
const CODE_SHAPE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;

const codes = new Set<string>();
const proseRefusals = new Set<string>();
const matchesPerFamily = new Map<string, number>(FAMILIES.map((family) => [family.name, 0]));
for (const file of sourceFiles) {
  const text = fs.readFileSync(file, 'utf8');
  for (const family of FAMILIES) {
    for (const match of text.matchAll(family.pattern)) {
      const candidate = match[1];
      if (!candidate) continue;
      matchesPerFamily.set(family.name, (matchesPerFamily.get(family.name) ?? 0) + 1);
      (CODE_SHAPE.test(candidate) ? codes : proseRefusals).add(candidate);
    }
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
  it('still reads every family of helper a code arrives through', () => {
    // Each family is asserted by name: renaming `msg`, or moving field refusals behind a differently named helper, empties
    // one family and fails here, where a single total would have absorbed the loss.
    const empty = FAMILIES.filter((family) => (matchesPerFamily.get(family.name) ?? 0) === 0).map((family) => family.name);
    expect(empty).toEqual([]);
    // And a coarse floor on the total, for a change that removes many at once.
    expect(codes.size).toBeGreaterThan(600);
  });

  it('skips only finished sentences, never a key it failed to recognise', () => {
    // The shape filter sends anything that is not lowercase-dotted to the skipped side. A camelCase key (`accounting.Book_...`)
    // would land there and be checked by nothing, so the skipped side is held to what it claims to be: prose, which always
    // has whitespace in it. This assertion fails on a code the filter could not classify.
    expect([...proseRefusals].filter((entry) => !/\s/.test(entry))).toEqual([]);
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

/**
 * The same defect on the success side, which this test did not look at: a handler that answers `successResponse(res, data,
 * 'messages.x')` with no `messages.x` in the catalogue shows the clerk a generic sentence after a save that actually worked.
 * The key is the third argument, so it is read as a `messages.*` literal rather than by position, and every one of them must
 * exist in both catalogues. The floor keeps a regex that has stopped matching from passing quietly.
 */
const SUCCESS_KEY = /'(messages\.[a-z0-9_]+)'/g;
const successKeys = new Set<string>();
for (const file of sourceFiles) {
  for (const match of fs.readFileSync(file, 'utf8').matchAll(SUCCESS_KEY)) successKeys.add(match[1]);
}

describe('every success message the server returns has a message in both catalogues', () => {
  it('reads a believable number of success keys', () => {
    // 250 is an erosion guard, not a dead-regex alarm: the tree carries 267 keys today, so a regex that stopped matching fails
    // here, and so does a regression that removed a whole module's worth of success messages while leaving the scan looking
    // healthy. A handful of legitimate removals stays under it. Raise it with the tree, and say what it was measured against.
    expect(successKeys.size).toBeGreaterThan(250);
  });

  for (const language of ['en', 'ar']) {
    it(`${language}: no success key is missing its message`, () => {
      const catalogue = readCatalogue(language);
      const missing = [...successKeys].filter((key) => !hasMessage(catalogue, key)).sort();
      expect(missing).toEqual([]);
    });
  }
});
