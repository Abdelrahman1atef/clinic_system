#!/usr/bin/env node
/**
 * 079: a first type gate for the files you changed.
 *
 * `tsc --noEmit -p tsconfig.json` is the real check, and `lint-types` runs it. It does not finish on the machine this work is done on: killed at 110
 * seconds, `rc=124`, and `--incremental` cannot help because the first run never completes to write its buildinfo. So a compile error reached a lane
 * twice this week, at twenty minutes a time, when the same error was findable in three seconds.
 *
 *   node scripts/typecheck-changed.cjs src/recovery/restore.ts tests/recovery/restore.test.ts
 *
 * **The options are the project's, not a copy of them.** This reads `tsconfig.json` (or `tsconfig.test.json` when a named file is under `tests/`, which
 * is the config `lint-types` uses for those files) through the compiler's own parser, so `extends`, `isolatedModules`, `strict` and anything added
 * tomorrow arrive without this file being edited. The only overrides are the two a single-file run needs: `noEmit`, and the file list.
 *
 * That is not a preference. The first version of this script restated the options by hand, and the copy was missing `isolatedModules` - so a type
 * re-export without `export type` passed here and failed `lint-types`. A gate that reports success for something the real check refuses is worse than
 * no gate. `--self-test` is that exact case, as a language rule rather than a bug that will be fixed: it writes a two-file fixture, asserts the check
 * rejects it with `TS1205`, and asserts the same fixture passes when `isolatedModules` is taken away. A negative control that depends on a defect we are
 * about to fix has a shelf life; a rule does not.
 *
 * What it is: a first gate, before a push. What it is not: the full check. It type-checks the files it is named and the files they import; a file it was
 * not given is not checked, and a green run here is not a green build. `lint-types` stays the answer to "does the server type-check".
 *
 * **Two limits, measured rather than assumed.**
 *
 * A file that pulls the whole server graph - anything under `src/modules` that reaches the app - needs more heap than Node's default: this box has
 * 1992 MB and a default ceiling of 1020 MB, and the run died at it (`rc=134`) until the ceiling was raised. The ceiling is set on the child below, so
 * nobody has to remember the flag; a leaf file is unaffected by it.
 *
 * The other limit cannot be fixed here: the Prisma client in a checkout is generated at image build, and `prisma generate` is OOM-killed on this box
 * (`rc=137`). So a model added to `schema.prisma` after the image was built - `organization_specialty.enabled`, `tenant_feature_overrides.narrowed_by` -
 * reads as an error here until the lane regenerates the client. A diagnostic naming a field that is plainly in the schema is that, not a defect in the
 * change; say so rather than casting it away.
 *
 * Exit codes: 0 the files it was given type-check; 1 they do not, and the compiler's own messages are printed; 2 it could not do the job at all - a
 * path that is not there, a config that will not parse - because a gate that passes when it did not run is the defect it exists to prevent.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const wantsSelfTest = argv.includes('--self-test');
const named = argv.filter((argument) => argument !== '--self-test');

const print = (text) => process.stdout.write(text.endsWith('\n') ? text : text + '\n');
const printError = (text) => process.stderr.write(text.endsWith('\n') ? text : text + '\n');

/**
 * Run the compiler over the files, through a config that **extends the project's own** and overrides only `noEmit` and the file list. Inheritance is
 * the compiler's, not a copy of the options: `extends` is resolved by `tsc` itself, so `isolatedModules`, `strict`, `skipLibCheck` and whatever is
 * added tomorrow arrive without this file being edited. The temp config lives outside the tree and is removed on the way out.
 */
const check = (files, configName, overrides) => {
  // Inside the project, and inside `node_modules/.cache`: the config has to sit where `extends` and the default `typeRoots` resolve the way they do for
  // the project's own check, and `node_modules` is ignored by git, so a run that is killed cannot leave a tracked file behind.
  const cache = path.join(root, 'node_modules', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const configFile = path.join(cache, `typecheck-changed.${process.pid}.${Math.random().toString(36).slice(2)}.json`);
  // `include: []` matters: `extends` would otherwise bring the parent's `include` with it and the compiler would read the whole `src` tree - which is the
  // full check, on a machine where the full check does not fit in memory (1 GB here; it dies at the heap limit, rc=134).
  fs.writeFileSync(configFile, JSON.stringify({ extends: path.relative(cache, path.join(root, configName)), compilerOptions: { noEmit: true, ...overrides }, include: [], files }, null, 2));
  const startedAt = Date.now();
  try {
    const tsc = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
    // The child's heap ceiling, because the default one is where a whole-graph check dies (1020 MB on a 2 GB box). It is a ceiling, not an allocation:
    // a leaf file uses a fraction of it.
    const result = spawnSync(tsc, ['-p', configFile], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: [process.env.NODE_OPTIONS, '--max-old-space-size=3072'].filter(Boolean).join(' ') } });
    return { status: result.status === null ? 1 : result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}`, elapsedMs: Date.now() - startedAt };
  } finally {
    fs.rmSync(configFile, { force: true });
  }
};

const usage = () => {
  printError('usage: node scripts/typecheck-changed.cjs <file.ts> [more.ts ...]');
  printError('       node scripts/typecheck-changed.cjs --self-test');
  return 2;
};

/**
 * The negative control: a type re-export without `export type` is a `TS1205` under `isolatedModules`, and the project has that on. The fixture lives in
 * a temporary directory, and the only overrides are the ones a fixture outside `src/` needs (`rootDir`, and no ambient types to look for); everything
 * else - `isolatedModules` above all - is the project's, inherited the same way a real run inherits it.
 */
const selfTest = () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'typecheck-changed-selftest-'));
  try {
    fs.writeFileSync(path.join(directory, 'shape.ts'), 'export type Shape = { width: number };\n');
    fs.writeFileSync(path.join(directory, 're-export.ts'), "import { Shape } from './shape';\nexport { Shape };\n");
    const fixture = [path.join(directory, 're-export.ts')];
    const fixtureOptions = { rootDir: directory, types: [], typeRoots: [] };

    const withRule = check(fixture, 'tsconfig.json', fixtureOptions);
    if (withRule.status === 0 || !/TS1205/.test(withRule.output)) {
      printError(`FAILED the self-test: the project's isolatedModules did not reject a type re-export (exit ${withRule.status}). The options are not being inherited.`);
      if (withRule.output.trim() !== '') printError(withRule.output.trim());
      return 1;
    }

    const withoutRule = check(fixture, 'tsconfig.json', { ...fixtureOptions, isolatedModules: false });
    if (withoutRule.status !== 0) {
      printError(`FAILED the self-test: the same file was rejected with isolatedModules off, so the case does not prove the rule is what caught it.`);
      if (withoutRule.output.trim() !== '') printError(withoutRule.output.trim());
      return 1;
    }

    print(`ok  self-test: the project's isolatedModules rejects a type re-export without \`export type\` (TS1205, ${withRule.elapsedMs}ms), and the same file passes with the rule taken away (${withoutRule.elapsedMs}ms)`);
    return 0;
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};

const main = () => {
  if (wantsSelfTest) return selfTest();
  if (named.length === 0) return usage();

  const files = named.map((file) => path.resolve(process.cwd(), file));
  const missing = files.filter((file) => !fs.existsSync(file));
  if (missing.length > 0) {
    // A path this script cannot find is a mistake in the command, not a clean run: refusing is the only answer that cannot be read as a pass.
    printError('these files are not there, so nothing was checked: ' + missing.join(', '));
    return 2;
  }

  // A file under `tests/` is checked the way `lint-types` checks it: `tsconfig.test.json` extends the other one and adds what a test needs.
  const configName = files.some((file) => file.split(path.sep).includes('tests')) ? 'tsconfig.test.json' : 'tsconfig.json';
  const result = check(files, configName, {});
  if (result.output.trim() !== '') {
    printError(result.output.trimEnd());
  }
  if (result.status !== 0) {
    printError(`${files.length} file(s) checked with ${configName}, ${result.elapsedMs}ms - the compiler said no`);
    return result.status === 0 ? 1 : result.status;
  }
  // A silent pass cannot be told from a run that never happened, which is the same defect as a missing path passing: say what was checked.
  print(`ok  ${files.length} file(s) type-checked with ${configName} in ${result.elapsedMs}ms: ${files.map((file) => path.relative(root, file)).join(', ')}`);
  return 0;
};

process.exitCode = main();
