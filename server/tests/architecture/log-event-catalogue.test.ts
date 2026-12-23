import fs from 'fs';
import path from 'path';
import { LOG_EVENTS } from '../../src/shared/log/events';

/**
 * 079 WP-02 (#530): every `logEvent('name')` must be a key of `LOG_EVENTS`.
 *
 * `LogEventName` is `keyof typeof LOG_EVENTS`, so the compiler rejects an unknown name - but only in a run that type-checks.
 * `ts-jest` runs with `isolatedModules: true` (see `jest.config.js`, which says the type check lives in `lint-types`), so the
 * test run that a developer actually waits for cannot see this class of error. It reached CI on #513 as
 * `server/src/server.ts` calling `logEvent('jobs.ownership_lost')` for a name nobody had catalogued, and it cost a full
 * Windows cycle to find.
 *
 * The second case is the point of the first: the same shape exists wherever a string key is validated against a map at type
 * level. This file guards the one catalogue that bit us. A new catalogue with the same shape wants the same guard, which is
 * why the scan is written to report the names it found rather than to assert a bare `true`.
 */
const srcDir = path.resolve(__dirname, '../../src');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));

/** Every `logEvent('name'` in the tree, with the file it is in. */
const callSites = (): { name: string; file: string }[] =>
  files(srcDir).flatMap((file) =>
    [...fs.readFileSync(file, 'utf8').matchAll(/logEvent\(\s*'([a-zA-Z0-9_.]+)'/g)].map((m) => ({ name: m[1], file: path.relative(srcDir, file) })),
  );

describe('the log event catalogue (079 #530)', () => {
  it('catalogues every event name the code logs', () => {
    const known = new Set(Object.keys(LOG_EVENTS));
    const unknown = callSites().filter(({ name }) => !known.has(name));
    expect({ unknown: [...new Set(unknown.map(({ name, file }) => `${name} (${file})`))].sort() }).toEqual({ unknown: [] });
  });

  it('scans a tree worth scanning, so a broken matcher fails here instead of passing quietly', () => {
    const sites = callSites();
    expect(sites.length).toBeGreaterThan(90);
    expect(new Set(sites.map(({ name }) => name)).size).toBeGreaterThan(40);
  });

  it('catalogues no entry the code stopped logging, which would be a stale promise to the log pipeline', () => {
    const logged = new Set(callSites().map(({ name }) => name));
    // Entries logged by helpers that build the name dynamically are allowed to have no literal call site; the list is explicit
    // so a name that stops being used is noticed rather than assumed.
    const dynamic: string[] = [];
    const unused = Object.keys(LOG_EVENTS).filter((name) => !logged.has(name) && !dynamic.includes(name));
    expect({ unused }).toEqual({ unused: [] });
  });
});
