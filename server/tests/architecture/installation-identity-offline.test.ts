import fs from 'fs';
import path from 'path';
import { relative, sourceFiles, specifiersOf, srcDir } from './bypass-allowlist';

/**
 * 079 WP-04 T031-05, G12 §3.3: the verification makes no outbound call, asserted by the module having no HTTP client in its import graph rather than by
 * a comment.
 *
 * The promise this holds is the one T033 builds on: a licence is verified with the network down, on a machine that may have no network at all. A comment
 * saying so survives any number of imports; a graph with no HTTP client in it does not, and this is the difference between the two.
 *
 * Two cases, because they answer different questions. The first is about the primitive itself - the file that verifies a statement must be a leaf that
 * imports nothing from this codebase and no network module, so there is no path from it to a socket. The second is about the module it lives in: the mint,
 * the repository and the ACL helper may import whatever they need, and nothing they reach may carry an HTTP client.
 */
const MODULE = 'shared/installation-identity/';

const files = sourceFiles(srcDir).map((file) => ({ name: relative(file), text: fs.readFileSync(file, 'utf8') }));
const byName = new Map(files.map((f) => [f.name, f.text]));

/** Node builtins a primitive may use, and the network ones it may not: `http`, `https`, `net`, `tls`, `dgram` are the whole list of ways out. */
const NETWORK = /^(node:)?(https?|net|tls|dgram)$/;
/** Packages that are an HTTP client by another name. */
const CLIENT = /^(node-fetch|axios|undici|got|superagent|ky|request|isomorphic-fetch|cross-fetch)$/;

const isBuiltin = (specifier: string): boolean => specifier.startsWith('node:') || /^[a-z][a-z0-9_]*$/.test(specifier);

const resolveImport = (importer: string, specifier: string): string | undefined => {
  if (!specifier.startsWith('.')) return undefined;
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
  return [`${target}.ts`, `${target}/index.ts`].find((candidate) => byName.has(candidate));
};

/** Every file reachable from the module by relative imports, itself included. */
const graph = (): Set<string> => {
  const seen = new Set<string>();
  const queue = files.map((f) => f.name).filter((name) => name.startsWith(MODULE));
  while (queue.length) {
    const name = queue.pop() as string;
    if (seen.has(name)) continue;
    seen.add(name);
    for (const { specifier } of specifiersOf(byName.get(name) ?? '')) {
      const target = resolveImport(name, specifier);
      if (target) queue.push(target);
    }
  }
  return seen;
};

const reached = graph();
const verifier = `${MODULE}installation-identity.rules.ts`;

describe('G12 §3.3: the installation identity can answer with the network down (T031-05)', () => {
  it('the file that verifies a statement imports nothing from this codebase and no network module', () => {
    const specifiers = specifiersOf(byName.get(verifier) ?? '').map(({ specifier }) => specifier);

    // A leaf: no relative import at all, so there is no path from the primitive into `src/` that could reach a client later.
    expect(specifiers.filter((specifier) => specifier.startsWith('.'))).toEqual([]);
    // And the packages it does name are node builtins, none of them a way out.
    expect(specifiers.filter((specifier) => !isBuiltin(specifier))).toEqual([]);
    expect(specifiers.filter((specifier) => NETWORK.test(specifier) || CLIENT.test(specifier))).toEqual([]);
    // `fetch` needs no import, so it is searched for rather than inferred from one.
    expect(byName.get(verifier) ?? '').not.toMatch(/\bfetch\s*\(/);
  });

  it('nothing the identity module reaches carries an HTTP client', () => {
    // Not vacuous: the walk resolves real files, and the mint and the repository are in it. A guard that walked one leaf would pass whatever happened
    // to the rest of the module.
    expect(reached.size).toBeGreaterThanOrEqual(10);
    expect([...reached]).toEqual(expect.arrayContaining([verifier, `${MODULE}installation-identity.mint.ts`, 'config/db.ts']));

    const offenders = [...reached].flatMap((name) =>
      specifiersOf(byName.get(name) ?? '')
        .map(({ specifier }) => specifier)
        .filter((specifier) => NETWORK.test(specifier) || CLIENT.test(specifier))
        .map((specifier) => `${name} -> ${specifier}`)
    );
    expect(offenders).toEqual([]);

    const calls = [...reached].filter((name) => /\bfetch\s*\(/.test(byName.get(name) ?? ''));
    expect(calls).toEqual([]);
  });
});
