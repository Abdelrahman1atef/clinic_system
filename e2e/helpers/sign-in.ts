// 026 (US6, R24): signs a user in through the real sign-in form (never a storageState shortcut — the session
// cookie is HttpOnly and set by the server's `Set-Cookie`, so a real browser round trip is the only way to get
// it). `switchLanguage` toggles English/Arabic the same way a person would, from the sign-in screen's header.
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { type Lang, t } from './i18n';

export async function switchLanguage(page: Page, lang: Lang) {
  const current = (await page.getAttribute('html', 'lang')) ?? 'en';
  if (current === lang) return;
  await page.getByRole('button', { name: t(current as Lang, 'common.language') }).click();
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

/** Signs the current session out via the user menu (UserMenu.tsx) — *Sign out*, back at the sign-in screen. */
export async function signOut(page: Page, lang: Lang = 'en') {
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('button', { name: t(lang, 'common.logout') }).click();
  await page.waitForURL(/\/login/);
}

/** Switches the signed-in user (sign out, then sign in as someone else) — used where a role's own grant matters
 * (e.g. only a provider may start a visit). */
export async function switchUser(page: Page, email: string, password: string, lang: Lang = 'en') {
  await signOut(page, lang);
  await signIn(page, email, password, lang);
}
