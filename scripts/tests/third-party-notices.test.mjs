import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { collectBundlePackages } from '../../client/scripts/bundle-packages.mjs';

/**
 * 079 (WP-03 T128): the notices file a clinic receives, and the guard that keeps it equal to the tree that ships.
 *
 * The generator reads an installed tree and writes one entry per package. What these cases hold it to is the part that is easy to get wrong and
 * invisible when it is: that every package in the tree appears, including the ones npm nests and scopes; that a package which ships no licence file
 * says so rather than being passed over; that a package with nothing to state stops the run instead of being omitted; and that the file a previous run
 * wrote is compared with the tree, so a dependency added afterwards fails rather than shipping under an older notice.
 *
 * The last of those is the whole point: a notices file that is generated once and never checked again is the defect this task exists to close, and a
 * guard that reads a lockfile or a list would pass on exactly the tree it was supposed to notice had changed.
 *
 * `node --test scripts/tests/*.test.mjs`, the same way `desktop/tests` runs.
 */
const HERE = import.meta.dirname;
const REPO = join(HERE, '..', '..');
const GENERATOR = join(REPO, 'scripts', 'third-party-notices.mjs');

const MIT = `MIT License

Copyright (c) 2026 Example

Permission is hereby granted, free of charge, to any person obtaining a copy of this software.
`;

const APACHE_HEAD = `Apache License
Version 2.0, January 2004
http://www.apache.org/licenses/
`;

/** A throwaway tree. `files` maps a relative path to its content. */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'notices-'));
  for (const [relative, content] of Object.entries(files)) {
    const full = join(root, relative);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return root;
}

/** The two files the generator reads from the repository, so a fixture root behaves like one. */
function support(extra = {}) {
  return {
    'scripts/notices/components.json': JSON.stringify({ vendoredTexts: {}, components: [] }, null, 2),
    'scripts/notices/exceptions.json': JSON.stringify({ packages: [] }, null, 2),
    ...extra,
  };
}

function pkg(name, version, extra = {}) {
  return JSON.stringify({ name, version, ...extra }, null, 2);
}

function run(args) {
  const result = spawnSync(process.execPath, [GENERATOR, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

test('every package in the installed tree gets an entry with its own licence text', () => {
  const root = tree({
    ...support(),
    'modules/alpha/package.json': pkg('alpha', '1.0.0', { license: 'MIT' }),
    'modules/alpha/LICENSE': MIT,
    'modules/@scope/beta/package.json': pkg('@scope/beta', '2.3.4', { license: 'ISC' }),
  });
  const out = join(root, 'THIRD_PARTY_NOTICES.txt');
  const result = run(['--modules', join(root, 'modules'), '--root', root, '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(out, 'utf8');
  assert.match(text, /^alpha 1\.0\.0$/m);
  assert.match(text, /^@scope\/beta 2\.3\.4$/m);
  assert.ok(text.includes(MIT.trim()), 'the licence text is the package\'s own, verbatim');
  assert.match(text, /Declared licence \(the package's own package\.json\): ISC/);
  // The package that ships no licence file is named in the summary and in its own entry, not left out.
  assert.match(text, /Packages that ship no licence file: 1/);
  assert.match(text, /@scope\/beta 2\.3\.4 \(declares ISC\)/);
  assert.match(text, /Licence files in the package: none\./);
  // And the file says what it is not.
  assert.match(text, /it is not\s+legal advice/);
});

test('a package npm nested, and one inside a scope, are both found', () => {
  const root = tree({
    ...support(),
    'modules/a/package.json': pkg('a', '1.0.0', { license: 'MIT' }),
    'modules/a/LICENSE': MIT,
    'modules/a/node_modules/c/package.json': pkg('c', '9.9.9', { license: 'MIT' }),
    'modules/a/node_modules/c/LICENSE': MIT,
    'modules/@scope/d/package.json': pkg('@scope/d', '0.1.0', { license: 'MIT' }),
    'modules/@scope/d/LICENSE.md': MIT,
  });
  const out = join(root, 'n.txt');
  const result = run(['--modules', join(root, 'modules'), '--root', root, '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(out, 'utf8');
  for (const heading of ['a 1.0.0', 'c 9.9.9', '@scope/d 0.1.0']) assert.match(text, new RegExp(`^${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.match(text, /Licence files in the package: LICENSE\.md/);
});

test('one package at two paths is one entry that lists both', () => {
  const root = tree({
    ...support(),
    'modules/x/package.json': pkg('x', '1.0.0', { license: 'MIT' }),
    'modules/x/LICENSE': MIT,
    'modules/y/package.json': pkg('y', '1.0.0', { license: 'MIT' }),
    'modules/y/LICENSE': MIT,
    'modules/y/node_modules/x/package.json': pkg('x', '1.0.0', { license: 'MIT' }),
    'modules/y/node_modules/x/LICENSE': MIT,
  });
  const out = join(root, 'n.txt');
  const result = run(['--modules', join(root, 'modules'), '--root', root, '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(out, 'utf8');
  assert.equal(text.split('\nx 1.0.0\n').length - 1 + (text.startsWith('x 1.0.0\n') ? 1 : 0), 1, 'x 1.0.0 appears exactly once');
  assert.match(text, /Read from: .*modules[\\/]x, .*modules[\\/]y[\\/]node_modules[\\/]x/);
});

test('a package with neither a licence field nor a licence file stops the run, and an exception states it instead', () => {
  const root = tree({
    ...support(),
    'modules/mystery/package.json': pkg('mystery', '0.0.1'),
  });
  const out = join(root, 'n.txt');
  const failed = run(['--modules', join(root, 'modules'), '--root', root, '--out', out]);
  assert.equal(failed.status, 1, 'a package nothing can be said about is a failure, not a silent omission');
  assert.match(failed.stderr, /mystery@0\.0\.1 declares no licence and ships no licence file/);

  writeFileSync(
    join(root, 'scripts/notices/exceptions.json'),
    JSON.stringify({ packages: [{ package: 'mystery', reason: 'the package states no licence anywhere', evidence: 'opened 0.0.1: package.json has no license field and the tarball has no licence file' }] }, null, 2),
  );
  const accepted = run(['--modules', join(root, 'modules'), '--root', root, '--out', out]);
  assert.equal(accepted.status, 0, accepted.stderr);
  const text = readFileSync(out, 'utf8');
  assert.match(text, /mystery 0\.0\.1/);
  assert.match(text, /the package states no licence anywhere/, 'the reason is printed beside the package, so a reader sees it');
});

/**
 * #563, the whole path rather than the walk alone: the plugin's discovery decides the bundle manifest, and the generator
 * decides whether the tree can be stated. These two cases run both, in the two directions one rule has to hold.
 */
const bundleManifestOf = (root, ids) => {
  const { packages, firstParty } = collectBundlePackages(ids, { root: join(root, 'client'), repoRoot: root });
  const file = join(root, 'client/dist/licenses/bundle-packages.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ builtFrom: 'client', packages, firstParty }, null, 2));
  return file;
};

test('a package\'s own private entry point reaches the generator as its owner and fails nothing', () => {
  const root = tree({
    ...support(),
    'client/node_modules/write-excel-file/package.json': pkg('write-excel-file', '4.1.1', { license: 'MIT' }),
    'client/node_modules/write-excel-file/LICENSE': MIT,
    'client/node_modules/write-excel-file/browser/package.json': JSON.stringify(
      { private: true, name: 'write-excel-file/browser', version: '1.0.0' },
      null,
      2,
    ),
  });
  const bundle = bundleManifestOf(root, [join(root, 'client/node_modules/write-excel-file/browser/index.js')]);
  const out = join(root, 'n.txt');
  const result = run(['--modules', join(root, 'client/node_modules'), '--root', root, '--bundle', bundle, '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(out, 'utf8');
  assert.match(text, /^write-excel-file 4\.1\.1$/m);
  assert.ok(!text.includes('write-excel-file/browser'), 'the shim is not a package of its own');
});

test('an independent private dependency with no licence reaches the generator and fails under its own name', () => {
  // The other direction of the same rule: private means "subdirectory marker inside another package", not "exempt". A
  // private package installed as its own dependency states nothing, and the run must say so with its own name - not its
  // parent's, not a shim's.
  const root = tree({
    ...support(),
    'client/node_modules/host/package.json': pkg('host', '1.0.0', { license: 'MIT' }),
    'client/node_modules/host/LICENSE': MIT,
    'client/node_modules/vendored-private/package.json': JSON.stringify({ private: true, name: 'vendored-private', version: '2.0.0' }, null, 2),
  });
  const bundle = bundleManifestOf(root, [join(root, 'client/node_modules/vendored-private/index.js')]);
  const out = join(root, 'n.txt');
  const failed = run(['--modules', join(root, 'client/node_modules'), '--root', root, '--bundle', bundle, '--out', out]);
  assert.equal(failed.status, 1, 'a private dependency that states nothing is still a failure');
  assert.match(failed.stderr, /vendored-private@2\.0\.0 is in the app's bundle, declares no licence and ships no licence file/);
  assert.ok(!/host@1\.0\.0 is in the app's bundle/.test(failed.stderr), 'the failure names the package, not its neighbour');
});

test('a bundle that names one package at two versions quotes each from its own directory', () => {
  // #563: the plugin records name@version, so the manifest can carry both copies of one package. Each is quoted from the directory recorded beside it;
  // resolving the name once would put one version's text beside the other version's code.
  const root = tree({
    ...support(),
    'node_modules/base64-js/package.json': pkg('base64-js', '1.5.1', { license: 'MIT' }),
    'node_modules/base64-js/LICENSE': 'MIT License\n\nCopyright (c) 2026 Top Level\n',
    'node_modules/linebreak/package.json': pkg('linebreak', '1.1.0', { license: 'MIT' }),
    'node_modules/linebreak/LICENSE': MIT,
    'node_modules/linebreak/node_modules/base64-js/package.json': pkg('base64-js', '0.0.8', { license: 'MIT' }),
    'node_modules/linebreak/node_modules/base64-js/LICENSE': 'MIT License\n\nCopyright (c) 2026 Nested Copy\n',
    'client/dist/licenses/bundle-packages.json': JSON.stringify(
      {
        packages: [
          { name: 'base64-js', version: '0.0.8', dir: 'node_modules/linebreak/node_modules/base64-js' },
          { name: 'base64-js', version: '1.5.1', dir: 'node_modules/base64-js' },
        ],
        firstParty: [],
      },
      null,
      2,
    ),
  });
  const out = join(root, 'n.txt');
  const result = run(['--modules', join(root, 'node_modules'), '--root', root, '--bundle', join(root, 'client/dist/licenses/bundle-packages.json'), '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(out, 'utf8');
  assert.match(text, /^base64-js 0\.0\.8$/m);
  assert.match(text, /^base64-js 1\.5\.1$/m);
  assert.ok(text.includes('Copyright (c) 2026 Nested Copy'), 'the nested copy\'s own text is quoted');
  assert.ok(text.includes('Copyright (c) 2026 Top Level'), 'the top-level copy\'s own text is quoted');
  assert.match(text, /Packages in the clinic app's bundle: 2/);
});

test('a bundled package with neither a licence field nor a licence file stops the run, and an exception states it instead', () => {
  // #563: the payload tree refused this and the bundle half did not, so a bundled package that states nothing shipped as an entry quoting no licence.
  const root = tree({
    ...support(),
    'node_modules/alpha/package.json': pkg('alpha', '1.0.0', { license: 'MIT' }),
    'node_modules/alpha/LICENSE': MIT,
    'node_modules/mystery/package.json': pkg('mystery', '0.0.1'),
    'client/dist/licenses/bundle-packages.json': JSON.stringify(
      { packages: [{ name: 'mystery', version: '0.0.1', dir: 'node_modules/mystery' }], firstParty: [] },
      null,
      2,
    ),
  });
  const out = join(root, 'n.txt');
  const bundle = join(root, 'client/dist/licenses/bundle-packages.json');
  const failed = run(['--modules', join(root, 'node_modules'), '--root', root, '--bundle', bundle, '--out', out]);
  assert.equal(failed.status, 1, 'a bundled package nothing can be said about is a failure, not an entry with no licence');
  assert.match(failed.stderr, /mystery@0\.0\.1 is in the app's bundle, declares no licence and ships no licence file/);

  writeFileSync(
    join(root, 'scripts/notices/exceptions.json'),
    JSON.stringify(
      { packages: [{ package: 'mystery', reason: 'the package states no licence anywhere', evidence: 'opened 0.0.1: package.json has no license field and the tarball has no licence file' }] },
      null,
      2,
    ),
  );
  const accepted = run(['--modules', join(root, 'node_modules'), '--root', root, '--bundle', bundle, '--out', out]);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(readFileSync(out, 'utf8'), /mystery 0\.0\.1/);
});

test('the file a previous run wrote is compared with the tree, and a package added afterwards fails', () => {
  const root = tree({
    ...support(),
    'modules/alpha/package.json': pkg('alpha', '1.0.0', { license: 'MIT' }),
    'modules/alpha/LICENSE': MIT,
  });
  const modules = join(root, 'modules');
  const out = join(root, 'n.txt');
  assert.equal(run(['--modules', modules, '--root', root, '--out', out]).status, 0);
  const unchanged = run(['--modules', modules, '--root', root, '--out', out, '--check']);
  assert.equal(unchanged.status, 0, unchanged.stderr);
  assert.match(unchanged.stdout, /matches the shipped tree/);

  // A dependency lands in the payload after the notices were written. The notices file is unchanged; the check is what notices.
  mkdirSync(join(modules, 'newcomer'), { recursive: true });
  writeFileSync(join(modules, 'newcomer', 'package.json'), pkg('newcomer', '4.5.6', { license: 'MIT' }));
  writeFileSync(join(modules, 'newcomer', 'LICENSE'), MIT);
  const drifted = run(['--modules', modules, '--root', root, '--out', out, '--check']);
  assert.equal(drifted.status, 1, 'a package in the tree and not in the notices must fail the check');
  assert.match(drifted.stderr, /fallen out of step with the shipped tree/);
  assert.match(drifted.stderr, /newcomer 4\.5\.6/);
  // And a check with no file to compare against is a failure rather than a pass.
  const missing = run(['--modules', modules, '--root', root, '--out', join(root, 'absent.txt'), '--check']);
  assert.equal(missing.status, 1);
});

test('a bundled package is quoted from the directory the bundler recorded, not from a copy of the same name', () => {
  // The shape that failed on Windows (runs 51394289817 and 51394289865): `base64-js@0.0.8` is nested under a dependent while `1.5.1` sits at the top,
  // and `axios` exists only inside the app's own `node_modules`. A lookup by name finds the wrong copy or none.
  const root = tree({
    ...support(),
    'node_modules/base64-js/package.json': pkg('base64-js', '1.5.1', { license: 'MIT' }),
    'node_modules/base64-js/LICENSE': 'MIT License\n\nCopyright (c) 2026 Top Level\n',
    'node_modules/linebreak/package.json': pkg('linebreak', '1.1.0', { license: 'MIT' }),
    'node_modules/linebreak/LICENSE': MIT,
    'node_modules/linebreak/node_modules/base64-js/package.json': pkg('base64-js', '0.0.8', { license: 'MIT' }),
    'node_modules/linebreak/node_modules/base64-js/LICENSE': 'MIT License\n\nCopyright (c) 2026 Nested Copy\n',
    'client/node_modules/axios/package.json': pkg('axios', '1.23.0', { license: 'MIT' }),
    'client/node_modules/axios/LICENSE': 'MIT License\n\nCopyright (c) 2026 Axios In The App\n',
    'client/dist/licenses/bundle-packages.json': JSON.stringify(
      {
        packages: [
          { name: 'base64-js', version: '0.0.8', dir: 'node_modules/linebreak/node_modules/base64-js' },
          { name: 'axios', version: '1.23.0', dir: 'client/node_modules/axios' },
        ],
        firstParty: ['@clinic/ui'],
      },
      null,
      2,
    ),
  });
  const out = join(root, 'n.txt');
  const result = run(['--modules', join(root, 'node_modules'), '--root', root, '--bundle', join(root, 'client/dist/licenses/bundle-packages.json'), '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(out, 'utf8');
  assert.match(text, /Packages compiled into the clinic app's bundle/);
  assert.match(text, /First-party packages in the bundle.*@clinic\/ui/);
  // The nested copy's text, not the top-level 1.5.1's: that is the whole point of recording the directory.
  const bundleSection = text.slice(text.indexOf("3. Packages compiled into the clinic app's bundle"));
  assert.ok(bundleSection.includes('Copyright (c) 2026 Nested Copy'), 'the nested 0.0.8 copy is the one quoted');
  assert.ok(!bundleSection.includes('Copyright (c) 2026 Top Level'), 'the top-level 1.5.1 copy is not quoted for 0.0.8');
  // A package with no top-level install at all resolves from its own workspace tree.
  assert.ok(bundleSection.includes('Copyright (c) 2026 Axios In The App'));
  assert.match(text, /Read from: .*linebreak[\\/]node_modules[\\/]base64-js \(the directory the bundler recorded\)/);
  assert.match(text, /Read from: .*client[\\/]node_modules[\\/]axios \(the directory the bundler recorded\)/);
});

test('a bundle entry with no recorded directory falls back to an exact version, and says that it did', () => {
  const root = tree({
    ...support(),
    'modules/react/package.json': pkg('react', '19.2.8', { license: 'MIT' }),
    'modules/react/LICENSE': MIT,
    'client/dist/licenses/bundle-packages.json': JSON.stringify({ packages: [{ name: 'react', version: '19.2.8' }], firstParty: [] }, null, 2),
  });
  const out = join(root, 'n.txt');
  const result = run(['--modules', join(root, 'modules'), '--root', root, '--bundle', join(root, 'client/dist/licenses/bundle-packages.json'), '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(out, 'utf8');
  assert.match(text, /found by searching the installed trees, because the bundle recorded no directory/);
});

test('a recorded directory that holds a different version, with no exact match anywhere, stops the run', () => {
  const root = tree({
    ...support(),
    'modules/react/package.json': pkg('react', '19.2.8', { license: 'MIT' }),
    'modules/react/LICENSE': MIT,
    'client/dist/licenses/bundle-packages.json': JSON.stringify({ packages: [{ name: 'react', version: '19.3.0', dir: 'modules/react' }], firstParty: [] }, null, 2),
  });
  const mismatch = run([
    '--modules',
    join(root, 'modules'),
    '--root',
    root,
    '--bundle',
    join(root, 'client/dist/licenses/bundle-packages.json'),
    '--out',
    join(root, 'n.txt'),
  ]);
  assert.equal(mismatch.status, 1, 'quoting 19.2.8 text beside 19.3.0 code is the defect this stops');
  assert.match(mismatch.stderr, /no installed directory holds that name and version \(the recorded directory modules\/react holds react@19\.2\.8/);
});

test('libvips: the version comes from the package that carries it, and the LGPL text it does not carry is quoted from the checked-in copy', () => {
  // The real configuration, and a package shaped like `@img/sharp-win32-x64@0.35.6`: Apache text in LICENSE, the compound licence in package.json,
  // the libvips version in versions.json, and the DLLs beside it.
  const root = tree({
    ...support(),
    'scripts/notices/components.json': readFileSync(join(REPO, 'scripts/notices/components.json'), 'utf8'),
    'scripts/notices/LGPL-3.0.txt': readFileSync(join(REPO, 'scripts/notices/LGPL-3.0.txt'), 'utf8'),
    'modules/@img/sharp-win32-x64/package.json': pkg('@img/sharp-win32-x64', '0.35.6', { license: 'Apache-2.0 AND LGPL-3.0-or-later' }),
    'modules/@img/sharp-win32-x64/LICENSE': APACHE_HEAD,
    'modules/@img/sharp-win32-x64/versions.json': JSON.stringify({ vips: '8.18.8' }, null, 2),
    'modules/@img/sharp-win32-x64/lib/libvips-42.dll': 'binary',
    'modules/@img/sharp-win32-x64/lib/libvips-cpp-8.18.8.dll': 'binary',
  });
  const out = join(root, 'n.txt');
  const result = run(['--modules', join(root, 'modules'), '--root', root, '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(out, 'utf8');
  assert.match(text, /^libvips 8\.18\.8$/m, 'the version is the one the package records');
  assert.match(text, /Version read from: @img\/sharp-win32-x64\/versions\.json "\/vips"/);
  assert.match(text, /In the package: lib\/libvips-42\.dll/);
  assert.match(text, /In the package: lib\/libvips-cpp-8\.18\.8\.dll/);
  assert.match(text, /https:\/\/github\.com\/libvips\/libvips\/releases\/tag\/v8\.18\.8/, 'a source location for the version actually shipped');
  // The Apache half is the package's own file; the LGPL half is not in the package, so it is quoted from the checked-in copy once, under the package,
  // and the libvips entry points at it rather than repeating 165 lines.
  assert.ok(text.includes(APACHE_HEAD.trim()), 'the Apache text is the package\'s own LICENSE');
  assert.match(text, /Licence text for LGPL-3\.0-or-later: scripts\/notices\/LGPL-3\.0\.txt/);
  assert.match(text, /The package does not carry this text\. Checked-in copy, source https:\/\/www\.gnu\.org\/licenses\/lgpl-3\.0\.txt/);
  assert.equal(text.split('GNU LESSER GENERAL PUBLIC LICENSE').length - 1, 1, 'the LGPL text is quoted once');
  assert.match(text, /Licence text: quoted under @img\/sharp-win32-x64 0\.35\.6 above \(LGPL-3\.0, scripts\/notices\/LGPL-3\.0\.txt\); it is not repeated here\./);
  // Nothing here concludes anything.
  assert.match(text, /draws no conclusion/);
});

test('a carrier that is in the tree without the files the component entry names is a failure', () => {
  const root = tree({
    ...support(),
    'scripts/notices/components.json': readFileSync(join(REPO, 'scripts/notices/components.json'), 'utf8'),
    'scripts/notices/LGPL-3.0.txt': readFileSync(join(REPO, 'scripts/notices/LGPL-3.0.txt'), 'utf8'),
    'modules/@img/sharp-win32-x64/package.json': pkg('@img/sharp-win32-x64', '0.35.6', { license: 'Apache-2.0 AND LGPL-3.0-or-later' }),
    'modules/@img/sharp-win32-x64/LICENSE': APACHE_HEAD,
    'modules/@img/sharp-win32-x64/versions.json': JSON.stringify({ vips: '8.18.8' }, null, 2),
  });
  const result = run(['--modules', join(root, 'modules'), '--root', root, '--out', join(root, 'n.txt')]);
  assert.equal(result.status, 1, 'the notice must not describe a component the package does not carry');
  assert.match(result.stderr, /does not carry lib\/libvips-42\.dll/);
});

test('a checked-in text that no longer matches its digest stops the run', () => {
  const root = tree({
    ...support(),
    'scripts/notices/components.json': readFileSync(join(REPO, 'scripts/notices/components.json'), 'utf8'),
    'scripts/notices/LGPL-3.0.txt': `${readFileSync(join(REPO, 'scripts/notices/LGPL-3.0.txt'), 'utf8')}\nAn added sentence.\n`,
    'modules/alpha/package.json': pkg('alpha', '1.0.0', { license: 'MIT' }),
    'modules/alpha/LICENSE': MIT,
  });
  const result = run(['--modules', join(root, 'modules'), '--root', root, '--out', join(root, 'n.txt')]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /The text is no longer the one that was\s+checked in/);
});

test('the dental chart artwork is carried into the one file a clinic is given', () => {
  const artwork = 'THIRD-PARTY NOTICES\n\nreact-odontogram 0.6.0\nMIT License\n\nReact-Advanced-Odontogram v2.5.0\nMIT License\n';
  const root = tree({
    ...support(),
    'client/public/licenses/THIRD_PARTY_NOTICES.txt': artwork,
    'modules/alpha/package.json': pkg('alpha', '1.0.0', { license: 'MIT' }),
    'modules/alpha/LICENSE': MIT,
  });
  const out = join(root, 'n.txt');
  const result = run(['--modules', join(root, 'modules'), '--root', root, '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(out, 'utf8');
  assert.ok(text.includes(artwork.trim()), 'the artwork notices are reproduced verbatim');
  assert.match(text, /react-odontogram 0\.6\.0/);
  assert.match(text, /React-Advanced-Odontogram v2\.5\.0/);
});

test('the generator is deterministic: the same tree writes the same bytes', () => {
  const root = tree({
    ...support(),
    'modules/b/package.json': pkg('b', '1.0.0', { license: 'MIT' }),
    'modules/b/LICENSE': MIT,
    'modules/a/package.json': pkg('a', '2.0.0', { license: 'MIT' }),
    'modules/a/LICENSE': MIT,
  });
  const first = join(root, 'one.txt');
  const second = join(root, 'two.txt');
  assert.equal(run(['--modules', join(root, 'modules'), '--root', root, '--out', first]).status, 0);
  assert.equal(run(['--modules', join(root, 'modules'), '--root', root, '--out', second]).status, 0);
  assert.equal(readFileSync(first, 'utf8'), readFileSync(second, 'utf8'));
  // Sorted by name, so a directory listing's order cannot move the file.
  assert.ok(readFileSync(first, 'utf8').indexOf('\na 2.0.0\n') < readFileSync(first, 'utf8').indexOf('\nb 1.0.0\n'));
});
