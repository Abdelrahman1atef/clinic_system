import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectBundlePackages } from '../../../scripts/bundle-packages.mjs';

// 079 (WP-03 T128) / #563: what the Vite plugin records about the packages the bundle contains.
//
// The list is the only account of the browser's dependencies, and it is wrong in a way nothing notices: a list that names one version of a package the
// bundle carries twice still produces a plausible notices file, quoting one licence for code that ships under two.

const MIT = 'MIT License\n\nCopyright (c) 2026 Example\n';

/** A throwaway repository: `files` maps a path relative to the repository root to its content, and the app is `client/` inside it. */
function repo(files: Record<string, string>): { root: string; repoRoot: string } {
  const repoRoot = mkdtempSync(join(tmpdir(), 'bundle-packages-'));
  for (const [relative, content] of Object.entries(files)) {
    const full = join(repoRoot, relative);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return { root: join(repoRoot, 'client'), repoRoot };
}

const manifest = (name: string, version: string) => JSON.stringify({ name, version }, null, 2);

describe('collectBundlePackages', () => {
  it('keeps one package at two versions as two entries, each with its own directory', () => {
    // The shape that reaches the notices file: `base64-js@0.0.8` nested under a dependent and `1.5.1` at the top, both compiled into the bundle.
    const { root, repoRoot } = repo({
      'client/node_modules/base64-js/package.json': manifest('base64-js', '1.5.1'),
      'client/node_modules/base64-js/LICENSE': MIT,
      'client/node_modules/linebreak/package.json': manifest('linebreak', '1.1.0'),
      'client/node_modules/linebreak/node_modules/base64-js/package.json': manifest('base64-js', '0.0.8'),
      'client/node_modules/linebreak/node_modules/base64-js/LICENSE': MIT,
    });
    const ids = [
      join(root, 'node_modules/base64-js/index.js'),
      join(root, 'node_modules/linebreak/lib/linebreak.js'),
      join(root, 'node_modules/linebreak/node_modules/base64-js/index.js'),
    ];

    const { packages } = collectBundlePackages(ids, { root, repoRoot });

    expect(packages.map((entry) => `${entry.name}@${entry.version}`)).toEqual(['base64-js@0.0.8', 'base64-js@1.5.1', 'linebreak@1.1.0']);
    // Each entry keeps the directory its own copy came from: the notices quote that directory's licence text, and a name lookup would find the wrong
    // copy for one of the two. The directory is repository-relative, so the file that ships does not carry the build machine's layout.
    expect(packages.filter((entry) => entry.name === 'base64-js').map((entry) => entry.dir)).toEqual([
      'client/node_modules/linebreak/node_modules/base64-js',
      'client/node_modules/base64-js',
    ]);
  });

  it('keeps a private package that is itself the installed package, rather than attributing it upwards', () => {
    // The opposite direction of the shim case: a private manifest is skipped only while a non-private package sits above
    // it in the same node_modules tree. At the top of the tree there is nothing above it, so it is the installed package
    // and keeps its own name.
    const { root, repoRoot } = repo({
      'client/node_modules/private-tool/package.json': JSON.stringify({ name: 'private-tool', version: '3.1.0', private: true }, null, 2),
      'client/node_modules/private-tool/LICENSE': MIT,
      'client/node_modules/host/package.json': manifest('host', '1.0.0'),
      'client/node_modules/host/LICENSE': MIT,
      'client/node_modules/host/node_modules/nested-private/package.json': JSON.stringify(
        { name: 'nested-private', version: '0.2.0', private: true },
        null,
        2,
      ),
      'client/node_modules/host/node_modules/nested-private/LICENSE': MIT,
    });

    const { packages } = collectBundlePackages(
      [join(root, 'node_modules/private-tool/index.js'), join(root, 'node_modules/host/node_modules/nested-private/index.js')],
      { root, repoRoot },
    );

    // Both keep their own identity: one at the top of the tree, one at the top of a nested tree inside `host`.
    expect(packages.map((entry) => `${entry.name}@${entry.version}`)).toEqual(['nested-private@0.2.0', 'private-tool@3.1.0']);
  });

  it('attributes a module inside a package\'s own private entry point to the package that owns it', () => {
    // #563: write-excel-file 4.1.1 ships `browser/`, `node/`, `utility/` and `universal/`, each with a manifest that is
    // `"private": true` and a name of `write-excel-file/browser`. The nearest manifest is one of those, so the walk used to
    // report a package called `write-excel-file/browser@1.0.0` with no licence and fail the notices run over a package that
    // has nothing wrong with it. The rule holds for any package that ships a private manifest, so the fixture carries two.
    const { root, repoRoot } = repo({
      'client/node_modules/write-excel-file/package.json': manifest('write-excel-file', '4.1.1'),
      'client/node_modules/write-excel-file/LICENSE': MIT,
      'client/node_modules/write-excel-file/browser/package.json': JSON.stringify(
        { private: true, name: 'write-excel-file/browser', version: '1.0.0' },
        null,
        2,
      ),
      'client/node_modules/write-excel-file/node/package.json': JSON.stringify(
        { private: true, name: 'write-excel-file/node', version: '1.0.0' },
        null,
        2,
      ),
      'client/node_modules/other-tool/package.json': manifest('other-tool', '2.0.0'),
      'client/node_modules/other-tool/LICENSE': MIT,
      'client/node_modules/other-tool/shim/package.json': JSON.stringify({ private: true, name: 'other-tool/shim', version: '0.0.0' }, null, 2),
    });

    const { packages } = collectBundlePackages(
      [
        join(root, 'node_modules/write-excel-file/browser/index.js'),
        join(root, 'node_modules/write-excel-file/node/index.js'),
        join(root, 'node_modules/other-tool/shim/index.js'),
      ],
      { root, repoRoot },
    );

    expect(packages.map((entry) => `${entry.name}@${entry.version}`)).toEqual(['other-tool@2.0.0', 'write-excel-file@4.1.1']);
    expect(packages.map((entry) => entry.dir)).toEqual(['client/node_modules/other-tool', 'client/node_modules/write-excel-file']);
  });

  it('lists a module outside node_modules as first-party, private workspace package or not', () => {
    // The real client/package.json is `"private": true`; a blanket "skip private manifests" rule dropped every first-party
    // module from the list, which is the regression this case holds.
    const { root, repoRoot } = repo({
      'client/package.json': JSON.stringify({ name: 'clinic-client', version: '1.0.0', private: true }, null, 2),
      'client/src/main.tsx': '',
      'client/node_modules/react/package.json': manifest('react', '19.0.0'),
    });

    const { packages, firstParty } = collectBundlePackages([join(root, 'src/main.tsx'), join(root, 'node_modules/react/index.js')], {
      root,
      repoRoot,
    });

    expect(packages.map((entry) => `${entry.name}@${entry.version}`)).toEqual(['react@19.0.0']);
    expect(firstParty).toEqual(['clinic-client']);
  });

  it('reads a versioned module id as the package behind it', () => {
    const { root, repoRoot } = repo({ 'client/node_modules/zod/package.json': manifest('zod', '3.23.8') });

    const { packages } = collectBundlePackages([`${join(root, 'node_modules/zod/index.js')}?v=abc123`], { root, repoRoot });

    expect(packages).toEqual([{ name: 'zod', version: '3.23.8', dir: 'client/node_modules/zod' }]);
  });
});
