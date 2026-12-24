/**
 * 027 (R5, MVP v1.22 §25 P8, FR-020): creates the first platform owner — the account that invites every other operator.
 * Compiled into the image as `dist/cli/platform-bootstrap.js`; run locally with
 * `npx tsx src/cli/platform-bootstrap.ts --email … --name …`.
 *
 *   --email <email>     required
 *   --name <name>       optional, default "Platform Owner"
 *
 * The password comes from `PLATFORM_OWNER_PASSWORD_FILE` (a file path — never argv, never shell history) or, when that
 * is not set and the process is interactive, a hidden TTY prompt. Refuses: a password on the command line, a password
 * failing rule 7 / well known / containing the e-mail's name, and a second run when any platform owner already exists.
 * The account starts `active` and signs in with the password it was given (#694 removed the second step). Writes a platform audit entry
 * (`auth.bootstrap`) naming the operating-system user and host.
 */
import fs from 'fs';
import os from 'os';
import readline from 'readline';
import bcrypt from 'bcryptjs';
import { env } from '../config/env';
import prisma from '../config/db';
import redis from '../config/redis';
import { isWeakPassword } from '../shared/weak-passwords';
import { isQuickLoginEnabled } from '../modules/dev/dev.constants';
import * as adminRepository from '../modules/platform-admin/platform-admin.repository';
import { SECOND_FACTOR } from '../modules/platform-auth/platform-auth.constants';
import * as platformAuditService from '../modules/platform-audit/platform-audit.service';

const HASH_ROUNDS = 12;
const PASSWORD_MIN_LENGTH = 8;

export class PlatformBootstrapRefusal extends Error {}

export interface PlatformBootstrapArgs {
  email: string;
  name: string;
}

const meetsComplexity = (password: string): boolean =>
  password.length >= PASSWORD_MIN_LENGTH && /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password);

/** Refuses a password failing rule 7, a well-known weak one, or one containing the e-mail's local part. */
export const assertStrongPlatformPassword = (password: string, email: string): void => {
  if (!meetsComplexity(password)) {
    throw new PlatformBootstrapRefusal(`the password must be at least ${PASSWORD_MIN_LENGTH} characters with upper, lower and a digit`);
  }
  if (isWeakPassword(password)) throw new PlatformBootstrapRefusal('the password is too well-known — choose one nobody could guess');
  const localPart = email.split('@')[0]?.toLowerCase();
  if (localPart && localPart.length >= 3 && password.toLowerCase().includes(localPart)) {
    throw new PlatformBootstrapRefusal("the password must not contain the e-mail's name");
  }
};

/** The core of the command — no process I/O, so it is directly testable. */
export const runPlatformBootstrap = async (args: PlatformBootstrapArgs, password: string, options: { devActive?: boolean } = {}) => {
  assertStrongPlatformPassword(password, args.email);
  if (await adminRepository.anyWithRole('platform_owner')) {
    throw new PlatformBootstrapRefusal('a platform owner already exists — invite further operators from the console');
  }
  if (await adminRepository.findByEmail(args.email)) throw new PlatformBootstrapRefusal(`"${args.email}" is already a platform administrator`);

  const admin = await adminRepository.create({
    name: args.name.trim() || 'Platform Owner',
    email: args.email.trim().toLowerCase(),
    password_hash: await bcrypt.hash(password, HASH_ROUNDS),
    role: 'platform_owner',
    // Development with DEV_QUICK_LOGIN: `active` at once, so the console's Dev sign-in button finds the owner. #694: with no second step every owner
    // is active at once - a `pending_factor` row would be a state nothing can clear, and every guarded route reads `active`.
    status: options.devActive || !SECOND_FACTOR ? 'active' : 'pending_factor',
  });
  await platformAuditService.record({
    platform_admin_id: admin.id,
    role: 'platform_owner',
    action: 'auth.bootstrap',
    target_type: 'platform_admin',
    target_id: admin.id,
    outcome: 'success',
    changes: { os_user: os.userInfo().username, host: os.hostname() },
  });
  return admin;
};

// ---- process entry point (argv parsing, password source, exit codes) --------------------------------------------

export const parsePlatformBootstrapArgs = (argv: string[]): PlatformBootstrapArgs => {
  const value = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  if (argv.some((a) => a === '--password' || a.startsWith('--password='))) {
    throw new PlatformBootstrapRefusal('a password on the command line is refused — use PLATFORM_OWNER_PASSWORD_FILE or the prompt');
  }
  const email = value('email');
  if (!email) throw new PlatformBootstrapRefusal('--email is required');
  return { email, name: value('name') ?? 'Platform Owner' };
};

const promptHiddenPassword = (question: string): Promise<string> =>
  new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new PlatformBootstrapRefusal('no PLATFORM_OWNER_PASSWORD_FILE and no interactive terminal to prompt on'));
      return;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const output = process.stdout;
    (rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = (text: string) =>
      output.write(/[\r\n]/.test(text) || text.trim() === question.trim() ? text : '*');
    rl.question(question, (answer) => {
      rl.close();
      output.write('\n');
      resolve(answer);
    });
  });

const resolvePassword = async (): Promise<string> => {
  const path = env.PLATFORM_OWNER_PASSWORD_FILE;
  if (path) return fs.readFileSync(path, 'utf8').trim();
  return promptHiddenPassword("Platform owner's password: ");
};

const main = async () => {
  try {
    const args = parsePlatformBootstrapArgs(process.argv.slice(2));
    const password = await resolvePassword();
    const devActive = isQuickLoginEnabled({ NODE_ENV: process.env.NODE_ENV, DEV_QUICK_LOGIN: env.DEV_QUICK_LOGIN });
    const admin = await runPlatformBootstrap(args, password, { devActive });
    console.log(`platform bootstrap complete: owner=${admin.email} ${devActive ? '(development: active, use the console Dev sign-in button)' : '(sign in at the console to set up the authenticator)'}`);
  } catch (err) {
    console.error(`platform bootstrap refused: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
};

if (require.main === module) {
  void main().finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
}
