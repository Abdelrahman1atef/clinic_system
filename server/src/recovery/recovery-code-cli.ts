/**
 * 079 (#531): the two things the installation needs from Node about the recovery code - make one, and check one.
 *
 * `create` is called once, by the installer, at the moment the clinic is created: it writes the file and prints the code on stdout, so the summary the
 * operator reads and the file on the disk are the same value produced by the same call. `verify` is called by the reset tool before it changes anything.
 *
 * It lives here rather than in `src/cli` because it is the recovery service's own code: the alphabet, the hash and the file are one subject, and the
 * reset path is the only caller.
 *
 *   node dist/recovery/recovery-code-cli.js create --path <file> [--installation-id <id>] [--owner-email <address>]
 *   node dist/recovery/recovery-code-cli.js verify --path <file> --code <code>
 *
 * Exit: 0 when the command did what it was asked, 1 when it refused (and the reason on stderr). `verify` exits 1 for a wrong code - that is a refusal,
 * not a fault, and the caller distinguishes them by the sentence rather than by the number.
 */
import fs from 'fs';
import path from 'path';

import { createRecoveryCode, parseRecoveryCodeFile, verifyRecoveryCode } from './recovery-code';

interface Options {
  command: string;
  path: string;
  code: string;
  installationId: string | null;
  ownerEmail: string | null;
}

export const parseArgs = (argv: string[]): Options => {
  const options: Options = { command: argv[0] ?? '', path: '', code: '', installationId: null, ownerEmail: null };
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = (): string => {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      index += 1;
      return value;
    };
    if (arg === '--path') options.path = next();
    else if (arg === '--code') options.code = next();
    else if (arg === '--installation-id') options.installationId = next();
    else if (arg === '--owner-email') options.ownerEmail = next();
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (options.command !== 'create' && options.command !== 'verify') throw new Error('the command is `create` or `verify`');
  if (options.path === '') throw new Error('--path is required: the file the code is written to and read from');
  if (options.command === 'verify' && options.code === '') throw new Error('verify needs --code');
  return options;
};

/** Writes the file so that a half-written one can never be read as a valid one: a temporary beside it, then a rename. */
const writeAtomically = (file: string, contents: string): void => {
  const directory = path.dirname(file);
  if (!fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, contents, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporary, file);
};

export const run = (options: Options): number => {
  if (options.command === 'create') {
    const made = createRecoveryCode(options.installationId, new Date(), options.ownerEmail);
    writeAtomically(options.path, made.json);
    // The code, and nothing else on stdout: the caller prints it in the summary and must not have to parse a sentence to find it.
    process.stdout.write(made.display + '\n');
    return 0;
  }
  if (!fs.existsSync(options.path)) {
    process.stderr.write(`there is no recovery code file at ${options.path}: this installation was made without one, and the way back in is a restore from backup\n`);
    return 1;
  }
  let file;
  try {
    file = parseRecoveryCodeFile(fs.readFileSync(options.path, 'utf8'));
  } catch (error) {
    process.stderr.write((error as Error).message + '\n');
    return 1;
  }
  if (!verifyRecoveryCode(file, options.code)) {
    process.stderr.write('that is not the recovery code for this installation\n');
    return 1;
  }
  process.stdout.write(`the recovery code for ${file.installation_id ?? 'this installation'} is correct\n`);
  return 0;
};

/* istanbul ignore next -- the process entry point, exercised by the installer rather than by a unit test */
if (require.main === module) {
  let options: Options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write((error as Error).message + '\n');
    process.exit(1);
  }
  process.exit(run(options));
}
