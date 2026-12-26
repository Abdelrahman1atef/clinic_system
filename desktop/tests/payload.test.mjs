import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

/**
 * 079 (#357, #359): what the setup carries, and how big it is.
 *
 * He walked `Program Files` and reported `Host\app` with `node_modules` in it, then downloaded a 696 MB setup that took five to ten minutes. Both are
 * the same question asked from two sides: what is in the file he double-clicks, and what is in the folder afterwards. The answers live in one place -
 * `deploy/windows/setup/build-payload.ps1`, the only thing that decides what travels - so the cases below read it.
 *
 * They assert the decisions, not the spellings: a lockfile is not copied, a build's sources do not travel, a package's own tests and readmes are not
 * shipped, and the prune cannot remove something the installation runs without the build stopping.
 */
const root = path.resolve(import.meta.dirname, '..', '..');
const payloadScript = fs.readFileSync(path.join(root, 'deploy/windows/setup/build-payload.ps1'), 'utf8');

test('the installation holds a program, not a checkout', () => {
  // A lockfile is a build record. Nothing at run time reads one, and one in the folder is what makes a program look like somebody's working copy - but
  // `npm ci` refuses to run without one, so it travels in and leaves again once the dependencies are installed. The order is the assertion.
  const copiedLock = payloadScript.indexOf("'package-lock.json') -Destination (Join-Path $serverTarget 'package-lock.json'");
  const removedLock = payloadScript.indexOf("Remove-Item -LiteralPath $payloadLock");
  assert.ok(copiedLock > 0 && removedLock > copiedLock, 'the lockfile is copied in for npm ci and removed after it');
  assert.ok(payloadScript.indexOf('npm ci --omit=dev') < removedLock, 'the removal is after the install that needs it');
  // `package.json` does: the server is an ES module tree and Node reads it to start.
  assert.match(payloadScript, /Copy-Item[^\n]*'package\.json'[^\n]*-Destination[^\n]*\$serverTarget/);
  // A source map is the source a build was compiled from. It is not what a clinic runs, and it is the only way a build's sources still reach the
  // installation once the program is compiled.
  // Both trees: the program's `dist` and the app's. Two removals, one per tree, rather than one shared comment about source maps.
  // Three: the program, the app, and the dependencies' own maps. The program and the app are asserted by path below.
  assert.equal([...payloadScript.matchAll(/-Filter '\*\.map'/g)].length, 3, 'the program, the app and node_modules lose their source maps');
  assert.match(payloadScript, /Get-ChildItem -LiteralPath \(Join-Path \$serverTarget 'dist'\)[^\n]*-Filter '\*\.map'/);
  assert.match(payloadScript, /Get-ChildItem -LiteralPath \(Join-Path \$payload 'client\\dist'\)[^\n]*-Filter '\*\.map'/);
  // And a package's own tests, examples and readme: `npm ci --omit=dev` installs them, nothing that runs imports them, and they are the difference
  // between a runtime and a checkout.
  assert.match(payloadScript, /foreach \(\$pattern in @\('test', 'tests', '__tests__'\)\)/);
  // Source maps only, and only test folders: `docs`, `example` and `*.md` were in the first version of this prune and it took a package's own build output
  // (`node_modules\prisma\build\index.js`), which the post-check caught. What a prune may touch is a folder nothing imports and a file nothing reads.
  assert.match(payloadScript, /-Filter '\*\.map'/);
  // The guard on that prune: what the installation runs is checked afterwards, so a folder named `test` that a package imports is a build that stops
  // rather than an installation that fails on a clinic's machine.
  assert.match(payloadScript, /'dist\\server\.js', 'dist\\cli\\bootstrap\.js', 'node_modules\\prisma\\build\\index\.js'/);
  assert.match(payloadScript, /the prune removed something the installation runs/);
  // The build tool does not travel to the clinic: `build-payload.ps1` downloads a portable Git and runs `npm ci`, and it was in every setup because
  // the whole `deploy\windows` tree was copied.
  assert.match(payloadScript, /Remove-Item -LiteralPath \$buildScript -Force/);
});

test('the portable Git is pruned to the shell the installation runs, and proved after pruning', () => {
  // 696 MB, and most of what a clinic waits for is a documentation set it will never open.
  for (const gone of ['usr\\share\\man', 'usr\\share\\doc', 'usr\\share\\locale', 'usr\\lib\\perl5']) {
    assert.ok(payloadScript.includes(`'${gone}'`), `${gone} is not carried`);
  }
  // The removal list is a claim about a shell, and the only way to check a claim about a shell is to run it - every tool `deploy/local/start.sh`
  // needs, by name, including the one that writes the installation's secrets.
  assert.match(payloadScript, /\$probeScript = 'dirname \/a\/b && pwd && tr[^']*base64[^']*openssl version[^']*chmod --version >\/dev\/null'/);
  assert.match(payloadScript, /if \(\$LASTEXITCODE -ne 0/);
});

test('the payload build says where the megabytes are', () => {
  // "It is 696 MB" is answered next by "of what", and a number nobody can break down is one a person has to take on trust.
  assert.match(payloadScript, /what the setup carries, largest first:/);
  assert.match(payloadScript, /Sort-Object MB -Descending/);
});

test('the app the gateway serves carries no map of its sources', () => {
  // 079 (WP-02): the bundle is minified, so the bundler's manifest - `client\dist\.vite\manifest.json`, whose keys are source paths - is the
  // one place a source path survives the web build. It is the size check's input on the build machine and nothing on a clinic's machine reads
  // it, so it stops at the payload boundary rather than being switched off in `vite.config.ts`, where the size budget still needs it.
  assert.match(payloadScript, /\$clientManifest = Join-Path \$payload 'client\\dist\\\.vite'/);
  assert.match(payloadScript, /Remove-Item -LiteralPath \$clientManifest -Recurse -Force/);
});

test('the program the services run is stripped before it travels', () => {
  // 079 (WP-02): what a clinic's machine carries is what `npm run build` wrote, so the strip is asserted where the build is defined rather than
  // in this payload script. It runs after `tsc` and after the locales are copied - a strip before either would be a pass over a tree that is not
  // the one that ships - and it is the same file the build runs, not a second implementation of it.
  const serverPackage = JSON.parse(fs.readFileSync(path.join(root, 'server', 'package.json'), 'utf8'));
  const build = serverPackage.scripts.build;
  assert.match(build, /tsc/);
  assert.ok(build.indexOf('copy-locales.cjs') < build.indexOf('strip-output.cjs'), 'the strip runs after the compiled tree is complete');
  assert.ok(fs.existsSync(path.join(root, 'server', 'scripts', 'strip-output.cjs')), 'the strip script is in the checkout');
});

test('the payload refuses a server tree that was never stripped', () => {
  // 079 (WP-02): `build-payload.ps1` copies whatever `server\dist` the builder produced, so a machine that ran `tsc` alone would ship a readable
  // tree and nothing would notice - the copy succeeds and the file list is identical. The check is the stripper's own `--check`, run over the tree
  // about to be copied, so "a comment that should not be here" has one definition and there is no marker file to go stale.
  assert.match(payloadScript, /\$stripScript = Join-Path \$RepoRoot 'server\\scripts\\strip-output\.cjs'/);
  assert.match(payloadScript, /& node \$stripScript --check \(Join-Path \$serverSource 'dist'\)/);
  assert.match(payloadScript, /if \(\$LASTEXITCODE -ne 0\) \{\s*\n\s*throw \('the server in this payload is not stripped/);
});
