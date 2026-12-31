// 026 (US6, R24): signs a user in through the real sign-in form (never a storageState shortcut — the session
// cookie is HttpOnly and set by the server's `Set-Cookie`, so a real browser round trip is the only way to get
// it). `switchLanguage` toggles English/Arabic the same way a person would, from the sign-in screen's header.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { factorStatePath } from '../env';
import { type Lang, t } from './i18n';
import { totpCode } from './console';

/**
 * 028: authenticator secrets by e-mail — an Owner/Admin sets the second factor up at the first sign-in, then types a code
 * each time. 044: kept in a file with the recovery codes shown at set-up, so a later spec file (another worker after a
 * failure) can still sign the Owner in, and the second-factor journey has a recovery code to use.
 */
type FactorState = Record<string, { secret?: string; recovery?: string[]; lastStep?: number }>;
const readFactors = (): FactorState => {
  try {
    return JSON.parse(fs.readFileSync(factorStatePath, 'utf8')) as FactorState;
  } catch {
    return {};
  }
};
/** Merges `value` into the e-mail's record (secret, recovery codes, the last 30 s step a code was used in). */
const writeFactor = (email: string, value: FactorState[string]) => {
  const all = readFactors();
  fs.mkdirSync(path.dirname(factorStatePath), { recursive: true });
  fs.writeFileSync(factorStatePath, JSON.stringify({ ...all, [email]: { ...all[email], ...value } }, null, 2), 'utf8');
};
export const factorOf = (email: string): { secret: string; recovery: string[] } | null => {
  const record = readFactors()[email];
  return record?.secret ? { secret: record.secret, recovery: record.recovery ?? [] } : null;
};

/**
 * A code is accepted once per 30 s step (replay guard) — wait for the next step when this e-mail already used the current
 * one. 044: the last step is kept in the file too — a later spec file's worker would otherwise reuse a spent code.
 */
export async function freshCode(page: Page, email: string, secret: string): Promise<string> {
  const step = () => Math.floor(Date.now() / 30_000);
  if (readFactors()[email]?.lastStep === step()) await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
  writeFactor(email, { lastStep: step() });
  return totpCode(secret);
}

export async function switchLanguage(page: Page, lang: Lang) {
  // `<html lang>` can still read the previous page's value for a moment right after navigation (i18next's
  // language detector persists the choice and re-applies it asynchronously) — reading it once, immediately,
  // raced this and guessed the wrong button label. Matching on whichever of the two possible aria-labels the
  // toggle button actually has right now avoids depending on that timing.
  if ((await page.getAttribute('html', 'lang')) === lang) return;
  const toggle = page.getByRole('button', { name: t('en', 'common.language') }).or(page.getByRole('button', { name: t('ar', 'common.language') }));
  await expect(toggle).toBeVisible();
  if ((await page.getAttribute('html', 'lang')) === lang) return; // settled to the target while waiting above
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
}

export async function signIn(page: Page, email: string, password: string, lang: Lang = 'en') {
  await page.goto('/login');
  if (lang === 'ar') await switchLanguage(page, 'ar');
  await page.locator('input[name="identifier"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: t(lang, 'login.sign_in') }).click();
  // 028: Owners and Admins meet a second step — set-up the first time, a code afterwards.
  const codeInput = page.locator('input[name="code"]');
  await page.waitForFunction(() => !location.pathname.startsWith('/login') || document.querySelector('input[name="code"]') !== null);
  if (new URL(page.url()).pathname.startsWith('/factor-setup')) {
    const secret = (await page.locator('span[dir="ltr"]').first().innerText()).trim();
    await codeInput.fill(await freshCode(page, email, secret));
    await page.getByRole('button', { name: t(lang, 'mfa.confirm') }).click();
    const codes = page.getByRole('list', { name: t(lang, 'mfa.recovery_title') }).getByRole('listitem');
    await expect(codes.first()).toBeVisible();
    writeFactor(email, { secret, recovery: (await codes.allInnerTexts()).map((c) => c.trim()) });
    await page.getByLabel(t(lang, 'mfa.recovery_saved')).check();
    await page.getByRole('button', { name: t(lang, 'mfa.continue') }).click();
  } else if (factorOf(email) && (await codeInput.count()) > 0) {
    await codeInput.fill(await freshCode(page, email, factorOf(email)!.secret));
    await page.getByRole('button', { name: t(lang, 'mfa.verify') }).click();
  }
  // After a `signOut` from somewhere other than /dashboard, the app returns to that same page on the next
  // sign-in (AuthContext's `returnPath`) rather than always landing on /dashboard — so this only waits for the
  // sign-in form itself to be gone, not for a specific destination.
  await page.waitForURL((url) => !url.pathname.startsWith('/login') && !url.pathname.startsWith('/factor-setup'));
}

/** Signs the current session out via the user menu (UserMenu.tsx) — *Sign out*, back at the sign-in screen. The
 * trigger button is found by `aria-haspopup="dialog"` (language-agnostic) rather than its "Account: <name>"
 * text, which is only ever in English. */
export async function signOut(page: Page, lang: Lang = 'en') {
  // Many other things also use aria-haspopup="dialog" (AlertsBell, QueueDrawerButton, and — on a page like the
  // dental chart — several of its own toolbar buttons), so "last on the page" is not reliable; scoping to the
  // header landmark (role="banner", TopHeader's own <header>) is what actually narrows it to UserMenu.
  await page.getByRole('banner').locator('button[aria-haspopup="dialog"]').last().click();
  await page.getByRole('button', { name: t(lang, 'common.logout') }).click();
  await page.waitForURL(/\/login/);
}

/** Switches the signed-in user (sign out, then sign in as someone else) — used where a role's own grant matters
 * (e.g. only a provider may start a visit). */
export async function switchUser(page: Page, email: string, password: string, lang: Lang = 'en') {
  await signOut(page, lang);
  await signIn(page, email, password, lang);
}
