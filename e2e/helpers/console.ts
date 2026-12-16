// 027 (T097): helpers for the operator console specs — the first platform owner is created through the production CLI
// inside the api container, and TOTP codes are computed here (RFC 6238, SHA-1, 6 digits, 30 s) from the secret the
// first sign-in shows, so a real person's authenticator app is never needed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import { COMPOSE_ARGS, adminUrl, operatorStatePath, repoRoot } from '../env';

// #40: the console is served on the run's chosen host port, like the clinic app.
export const CONSOLE_URL = process.env.E2E_ADMIN_URL ?? adminUrl;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const base32Decode = (input: string): Buffer => {
  let bits = '';
  for (const char of input.replace(/=+$/, '').toUpperCase()) bits += BASE32.indexOf(char).toString(2).padStart(5, '0');
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
};

export const totpCode = (secret: string, at: number = Date.now()): string => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const value = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(value % 1_000_000).padStart(6, '0');
};

/**
 * 044: the e2e operator — one per stack, shared by the console and support-session specs (`platform-bootstrap` refuses a
 * second run). The authenticator secret shown at the first sign-in is kept in `e2e/.auth/operator.json` with the last
 * 30 s step a code was used in, so a later spec file can sign in again without a replayed code.
 */
export const OPERATOR = { email: 'operator@console-e2e.test', password: 'Console-E2e-Pass1x' };

type OperatorState = { created?: boolean; secret?: string; lastStep?: number };
const readOperator = (): OperatorState => {
  try {
    return JSON.parse(fs.readFileSync(operatorStatePath, 'utf8')) as OperatorState;
  } catch {
    return {};
  }
};
const writeOperator = (value: OperatorState) => {
  fs.mkdirSync(path.dirname(operatorStatePath), { recursive: true });
  fs.writeFileSync(operatorStatePath, JSON.stringify({ ...readOperator(), ...value }, null, 2), 'utf8');
};

/**
 * Creates the first platform owner through the production CLI. 044: the password reaches the container through
 * `exec -e PW` (a host variable is not seen inside `docker compose exec` otherwise — the file was empty and the CLI
 * refused it) and the CLI's own exit status is kept (it was hidden behind the clean-up's).
 */
export const bootstrapPlatformOwner = (email: string, password: string): void => {
  execFileSync(
    'docker',
    [
      'compose', ...COMPOSE_ARGS, 'exec', '-T', '-e', 'PW', 'api', 'sh', '-c',
      `printf '%s' "$PW" > /tmp/owner-pw && PLATFORM_OWNER_PASSWORD_FILE=/tmp/owner-pw node dist/cli/platform-bootstrap.js --email ${email} --name "E2E Operator"; status=$?; rm -f /tmp/owner-pw; exit $status`,
    ],
    { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, PW: password } },
  );
};

/** The operator exists (made once per stack). */
export const ensureOperator = (): void => {
  if (readOperator().created) return;
  bootstrapPlatformOwner(OPERATOR.email, OPERATOR.password);
  writeOperator({ created: true });
};

/** A code from a 30 s step this operator has not used yet (the console refuses a replayed code). */
export async function operatorCode(page: Page, secret: string): Promise<string> {
  const step = () => Math.floor(Date.now() / 30_000);
  if (readOperator().lastStep === step()) await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
  writeOperator({ lastStep: step() });
  return totpCode(secret);
}

/** Signs the operator in to the console — the first time it sets up the authenticator and keeps its secret. */
export async function consoleSignIn(page: Page): Promise<string> {
  ensureOperator();
  await page.goto(`${CONSOLE_URL}/sign-in`);
  await page.locator('input[name="email"]').fill(OPERATOR.email);
  await page.locator('input[name="password"]').fill(OPERATOR.password);
  await page.getByRole('button', { name: 'Continue' }).click();
  const shown = page.locator('span[dir="ltr"].font-data').first();
  await expect(page.locator('input[name="code"]')).toBeVisible();
  let secret = readOperator().secret;
  if (!secret || (await shown.isVisible())) {
    secret = (await shown.innerText()).trim();
    writeOperator({ secret });
    await page.locator('input[name="code"]').fill(await operatorCode(page, secret));
    await page.getByRole('button', { name: 'Confirm and continue' }).click();
    await page.getByLabel('I saved these codes').check();
    await page.getByRole('button', { name: /continue/i }).click();
  } else {
    await page.locator('input[name="code"]').fill(await operatorCode(page, secret));
    await page.keyboard.press('Enter');
  }
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  return secret;
}

/** A code for a step-up asked over a form: the next fresh step. */
export async function stepUpCode(page: Page): Promise<string> {
  const secret = readOperator().secret;
  if (!secret) throw new Error('the operator has not set up the authenticator yet');
  return operatorCode(page, secret);
}
