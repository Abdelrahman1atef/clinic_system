import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import Login from '../../pages/Login';
import * as authApi from '../../api/auth';
import * as publicApi from '../../api/public';
import { renderAnonymous } from '../render';
import { switchLanguage, t } from '../setup';
import en from '../../../public/locales/en/translation.json';
import ar from '../../../public/locales/ar/translation.json';
// Read with fs rather than imported: these live outside the client project, and the test runner's module graph is the client's.
const serverCatalogue = (lang: 'en' | 'ar'): { errors: Record<string, string> } =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../../server/src/config/locales/${lang}/translation.json`), 'utf8')) as { errors: Record<string, string> };
const serverEn = serverCatalogue('en');
const serverAr = serverCatalogue('ar');

vi.mock('../../api/auth');
vi.mock('../../api/public', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/public')>()), tenantHost: vi.fn(async () => ({ main: true })) }));

/**
 * #754: Google sign-in is an extra method on the hosted web build only, and its refusal comes back through the address bar
 * (`?google_error=<code>`), because a redirect flow has no JSON body to read.
 *
 * Two real misses are why this file reads the controller instead of writing its own URL:
 *
 * 1. The six sentences were first added to `accounting.events.errors` in both catalogues, so the screen would have rendered a raw key
 *    in Arabic and English alike, and no test noticed - the server's locale guard reads the server's catalogue, and this path never
 *    goes through the server's translator.
 * 2. The controller put the full key in the address (`errors.google_sign_in_expired`) while the screen prefixed `errors.` again, so
 *    the person would have read `errors.errors.google_sign_in_expired`. A case that hands in its own URL passes over exactly that
 *    disagreement, so the codes below are **taken from the controller's source**: the address it really builds is what gets rendered.
 */
const controllerPath = path.resolve(__dirname, '../../../../server/src/modules/auth/google/google-signin.controller.ts');
const controllerSource = fs.readFileSync(controllerPath, 'utf8');

/** Every bare code the controller can put in `?google_error=` (the dynamic one is asserted separately, below). */
const CONTROLLER_CODES = [...new Set([...controllerSource.matchAll(/google_error=([a-z_]+)/g)].map((m) => m[1]))];

const at = (tree: unknown, dotted: string): unknown =>
  dotted.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), tree);

describe('the Google refusal on the sign-in screen (#754)', () => {
  beforeEach(() => {
    vi.mocked(publicApi.tenantHost).mockReset().mockResolvedValue({ main: true });
    vi.mocked(authApi.installation).mockResolvedValue({ profile: 'hosted', trial: true, signup: true, google_sign_in: true });
  });

  it('reads the codes out of the controller, so a case cannot quietly invent its own address', () => {
    expect(CONTROLLER_CODES.length).toBeGreaterThanOrEqual(3);
    expect(CONTROLLER_CODES).toContain('google_sign_in_expired');
    // The address carries the bare code, never the catalogue's namespaced key: the screen adds the namespace.
    expect(CONTROLLER_CODES.every((code) => !code.startsWith('errors_'))).toBe(true);
  });

  it('keeps every Google sentence in the catalogue the screen reads, at the top level and in both languages', () => {
    const codes = Object.keys(serverEn.errors).filter((key) => key.startsWith('google_'));
    expect(codes.length).toBeGreaterThanOrEqual(6);
    for (const code of codes) {
      for (const tree of [en, ar]) {
        expect(typeof at(tree, `errors.${code}`)).toBe('string');
        expect((at(tree, `errors.${code}`) as string).length).toBeGreaterThan(20);
        // The place they were first written by mistake: the accounting screen's own errors, where this screen never looks.
        expect(at(tree, `accounting.events.errors.${code}`)).toBeUndefined();
      }
      // And the server's own catalogue says the same thing, so neither side can drift into a code the other has no words for.
      expect(typeof at(serverAr, `errors.${code}`)).toBe('string');
    }
  });

  it.each(CONTROLLER_CODES)('shows the sentence the controller\'s code stands for: %s', async (code) => {
    await switchLanguage('en');
    renderAnonymous(<Login />, `/login?google_error=${code}`);
    const sentence = t(`errors.${code}`);
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(screen.queryByText(`errors.${code}`)).toBeNull();
    expect(screen.queryByText(`errors.errors.${code}`)).toBeNull();
  });

  it('shows it in Arabic too', async () => {
    await switchLanguage('ar');
    renderAnonymous(<Login />, '/login?google_error=google_account_unknown');
    const sentence = t('errors.google_account_unknown');
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(screen.queryByText('google_account_unknown')).toBeNull();
    await switchLanguage('en');
  });

  it('still accepts a namespaced code, so an older server cannot put a raw key on the screen', async () => {
    await switchLanguage('en');
    renderAnonymous(<Login />, '/login?google_error=errors.google_sign_in_expired');
    expect(await screen.findByText(t('errors.google_sign_in_expired'))).toBeInTheDocument();
  });

  it('offers the button only where the installation says it has Google', async () => {
    await switchLanguage('en');
    const { unmount } = renderAnonymous(<Login />, '/login');
    expect(await screen.findByRole('button', { name: t('login.continue_with_google') })).toBeInTheDocument();
    unmount();

    vi.mocked(authApi.installation).mockResolvedValue({ profile: 'local', trial: false, signup: false, google_sign_in: false });
    renderAnonymous(<Login />, '/login');
    // A clinic's own machine: no button, because its routes refuse Google - a button that leads to a refusal is worse than none.
    await screen.findByLabelText(/^Password/);
    expect(screen.queryByRole('button', { name: t('login.continue_with_google') })).toBeNull();
  });
});
