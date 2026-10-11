// 026 (US6, R24): signs a user in through the real sign-in form (never a storageState shortcut — the session
// cookie is HttpOnly and set by the server's `Set-Cookie`, so a real browser round trip is the only way to get
// it). `switchLanguage` toggles English/Arabic the same way a person would, from the sign-in screen's header.
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { type Lang, t } from './i18n';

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
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: t(lang, 'login.sign_in') }).click();
  // After a `signOut` from somewhere other than /dashboard, the app returns to that same page on the next
  // sign-in (AuthContext's `returnPath`) rather than always landing on /dashboard — so this only waits for the
  // sign-in form itself to be gone, not for a specific destination.
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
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
