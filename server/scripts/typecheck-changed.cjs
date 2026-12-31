#!/usr/bin/env node
/**
 * 079: a first type gate for the files you changed.
 *
 * `tsc --noEmit -p tsconfig.json` is the real check, and `lint-types` runs it. It does not finish on the machine this work is done on: killed at 110
 * seconds, `rc=124`, and `--incremental` cannot help because the first run never completes to write its buildinfo. So a compile error reached a lane
 * twice this week, at twenty minutes a time, when the same error was findable in three seconds.
 *
 * This runs the project's own strictness over the files you name, and nothing else:
 *
 *   node scripts/typecheck-changed.cjs src/recovery/restore.ts tests/recovery/restore.test.ts
 *
 * What it is: a first gate, before a push. What it is not: the full check. It type-checks the files it is given and the files they import - a file you
 * did not name is not checked, and a green run here is not a green build. `lint-types` is still the answer to "does the server type-check".
 *
 * It exists because it was measured against a real defect. The case it was proved on: `installedSide(state.record.installed_version)` where the helper
 * took `string | null` and the record's field is `string | null | undefined`. On `src/recovery/restore.ts` this answers `rc=2` in 2 seconds with
 * `TS2345` at the exact line `lint-types` reported after twenty minutes, and `rc=0` in 3 seconds once the signature is widened.
 *
 * The compiler options are the project's, minus the parts that make the whole-program run expensive: `skipLibCheck` keeps `.d.ts` files out of it, and
 * `noEmit` means nothing lands in the tree. `types` names `jest` as well as `node` so a test file can be named here too; a source file does not care.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const named = process.argv.slice(2);
if (named.length === 0) {
  console.error('usage: node scripts/typecheck-changed.cjs <file.ts> [more.ts ...]');
  process.exit(2);
}

const files = named.map((file) => path.resolve(process.cwd(), file));
const missing = files.filter((file) => !fs.existsSync(file));
if (missing.length > 0) {
  // A path this script cannot find is a mistake in the command, not a clean run: refusing is the only answer that cannot be read as a pass.
  console.error('these files are not there, so nothing was checked: ' + missing.join(', '));
  process.exit(2);
}

const config = {
  compilerOptions: {
    target: 'ES2022',
    module: 'commonjs',
    moduleResolution: 'node',
    strict: true,
    skipLibCheck: true,
    esModuleInterop: true,
    resolveJsonModule: true,
    noEmit: true,
    types: ['node', 'jest'],
    typeRoots: [path.join(root, 'node_modules', '@types')],
  },
  files,
};

// Outside the tree, and removed on the way out: a config written into the repository is a file that shows up in someone's `git status`.
const configFile = path.join(os.tmpdir(), `tsconfig.changed.${process.pid}.json`);
fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
const tsc = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
try {
  const result = spawnSync(tsc, ['-p', configFile], { stdio: 'inherit', cwd: root });
  // A compiler that could not be started is a failure too, and `status === null` is how that arrives.
  process.exit(result.status === null ? 1 : result.status);
} finally {
  fs.rmSync(configFile, { force: true });
}
