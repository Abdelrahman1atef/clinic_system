import fs from 'fs';
import path from 'path';

import * as realRedis from '../../src/config/redis';

/**
 * #370: **a hand-written mock of `config/redis` is a second definition of that module, and nothing was checking it against the first.**
 *
 * That is the same shape as the bug that took four files to the Owner's machine: a check that describes the thing instead of touching it. Here it was a
 * test-side version - five files mocked the client with `{ default: ... }`, the module grew `redisConfigured`, and a caller that started importing it
 * became `undefined` inside those mocks. The failure is not subtle once it happens (`TypeError: redisConfigured is not a function`), but it happens in CI,
 * one file at a time, on a branch that has nothing to do with the import that landed.
 *
 * So the rule is mechanical: **every mock of that module must provide every export the real one has.** The names come from requiring the module, not from a
 * list written here, so an export added tomorrow is covered by the same test rather than by whoever remembers this file exists.
 *
 * The client is `lazyConnect`, so requiring the module here opens no socket - which is the same property `tests/config/redis-no-profile.test.ts` relies on.
 */
const REDIS = /^\.\.\/\.\.\/src\/config\/redis$/;
const TESTS = path.resolve(__dirname, '..');

/** Every test file that mocks the module by hand. */
const mocksOfRedis = (): { file: string; source: string }[] => {
  const found: { file: string; source: string }[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.test.ts')) {
        const source = fs.readFileSync(full, 'utf8');
        // This file is skipped by name: the only `jest.mock('...config/redis'` text in it is the example the anchor below reads, and a guard that counted
        // its own example as a mock would demand the example be a superset of the module - true, but it is not what the file is checking.
        const file = path.relative(TESTS, full).split(path.sep).join('/');
        if (file !== 'architecture/redis-mock-parity.test.ts' && /jest\.mock\(\s*['"][^'"]*config\/redis['"]/.test(source)) found.push({ file, source });
      }
    }
  };
  walk(TESTS);
  return found;
};

/**
 * The keys of the object a `jest.mock('.../config/redis', factory)` call returns. Read by scanning the factory rather than by running it: a factory may
 * close over test state and running it here would be a second execution of somebody else's mock.
 *
 * **It reads the first such call in a file and no more.** Every file that mocks this module today has one, so the limit costs nothing now; a file that grew a
 * second would have it unchecked, which is the kind of thing that is worth saying out loud rather than leaving to be discovered.
 */
const keysOfMock = (source: string): string[] => {
  const at = source.search(/jest\.mock\(\s*['"][^'"]*config\/redis['"]/);
  const rest = source.slice(at);
  // The arrow function's body: either `=> ({ ... })` or `=> { ... return { ... } }`.
  const arrow = rest.indexOf('=>');
  const body = rest.slice(arrow + 2);
  const objectAt = body.indexOf('{');
  if (objectAt < 0) return [];
  // A block body has its `return` inside; the object literal is the first `{` after it.
  const isBlock = /^\s*\{[\s\S]*\breturn\s*\{/.test(body) && !/^\s*\(\s*\{/.test(body);
  const from = isBlock ? body.indexOf('{', body.indexOf('return')) : objectAt;
  const text = body.slice(from);

  const keys: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    // A comment first: a mock's reason usually contains an apostrophe, and reading that as the start of a string would swallow the rest of the factory.
    if (ch === '/' && text[i + 1] === '/') {
      const newline = text.indexOf('\n', i);
      if (newline < 0) break;
      i = newline;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i);
      if (close < 0) break;
      i = close + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '{' || ch === '(' || ch === '[') { depth += 1; continue; }
    if (ch === '}' || ch === ')' || ch === ']') {
      depth -= 1;
      if (depth === 0) break;
      continue;
    }
    if (depth === 1 && /[A-Za-z_$]/.test(ch)) {
      const match = /^([A-Za-z_$][\w$]*)\s*:/.exec(text.slice(i));
      if (match) {
        keys.push(match[1]);
        i += match[1].length - 1;
      }
    }
  }
  return keys;
};

describe('every hand-written mock of config/redis is a superset of the module (#370)', () => {
  const exports = Object.keys(realRedis).filter((name) => name !== '__esModule');

  it('finds the mocks, and the module really exports more than the client', () => {
    // A test that silently matched nothing would pass for ever; this is the anchor.
    expect(mocksOfRedis().length).toBeGreaterThan(0);
    expect(exports).toEqual(expect.arrayContaining(['default', 'redisConfigured', 'RedisNotInProfileError']));
  });

  it('gives each mock every export, so an import that lands is never undefined', () => {
    const missing = mocksOfRedis().flatMap(({ file, source }) => {
      const keys = new Set(keysOfMock(source));
      return exports.filter((name) => !keys.has(name)).map((name) => `${file}: ${name}`);
    });
    expect(missing).toEqual([]);
  });

  it('and invents none, so a mock cannot describe an export the module does not have', () => {
    // The other direction. A superset check alone passes a mock that also carries a name the module never exported - and that mock then satisfies a test
    // that imports something which does not exist, which is the same defect as the one that started this: a second definition nothing compares.
    // `__esModule` is the one key a factory must add, because it is how the module system is told this is an ES module.
    const invented = mocksOfRedis().flatMap(({ file, source }) => {
      const keys = keysOfMock(source);
      return keys.filter((key) => key !== '__esModule' && !exports.includes(key)).map((key) => `${file}: ${key}`);
    });
    expect(invented).toEqual([]);
  });

  it('reads the keys it claims to read', () => {
    // The scanner is the weak part of this test, so it is checked on both shapes it must understand rather than trusted: an object-bodied factory, and the
    // block-bodied one that sets something up and returns the object (which is how `idempotency-redis.test.ts` writes its mock).
    expect(keysOfMock(`jest.mock('../../src/config/redis', () => ({ __esModule: true, default: { get: () => null }, redisConfigured: () => true }));`))
      .toEqual(['__esModule', 'default', 'redisConfigured']);
    expect(keysOfMock(`jest.mock('../../src/config/redis', () => {
      const store = new Map<string, string>();
      // A reason line with an apostrophe in it, which is what broke the first version of this scanner.
      return { __esModule: true, default: { store }, RedisNotInProfileError: class extends Error {} };
    }));`)).toEqual(['__esModule', 'default', 'RedisNotInProfileError']);
  });
});
