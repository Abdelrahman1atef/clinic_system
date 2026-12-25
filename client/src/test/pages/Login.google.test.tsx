import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import Login from '../../pages/Login';
import * as authApi from '../../api/auth';
import * as publicApi from '../../api/public';
import { renderAnonymous } from '../render';
import { switchLanguage, t } from '../setup';
import en from '../../../public/locales/en/translation.json';
import ar from '../../../public/locales/ar/translation.json';

vi.mock('../../api/auth');
vi.mock('../../api/public', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/public')>()), tenantHost: vi.fn(async () => ({ main: true })) }));

/**
 * #754: Google sign-in is an extra method on the hosted web build only, and its refusal comes back through the address bar
 * (`?google_error=<code>`), because a redirect flow has no JSON body to read.
 *
 * This file exists because of a real miss: the six sentences were added to the wrong object in both catalogues, so the screen
 * would have rendered `errors.google_sign_in_expired` - the raw key - in Arabic and English alike, and no test noticed, because
 * the server's locale-coverage guard reads the server's catalogue and this path never goes through the server's translator. So
 * the cases here assert the words the person reads, not the key that produced them.
 */
const GOOGLE_ERRORS = [
  'errors.google_sign_in_not_configured',
  'errors.google_sign_in_failed',
  'errors.google_sign_in_expired',
  'errors.google_account_unknown',
  'errors.google_email_unverified',
  'errors.google_sign_in_choose_clinic',
];

const at = (tree: unknown, dotted: string): unknown =>
  dotted.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), tree);

describe('the Google refusal on the sign-in screen (#754)', () => {
  beforeEach(() => {
    vi.mocked(publicApi.tenantHost).mockReset().mockResolvedValue({ main: true });
    vi.mocked(authApi.installation).mockResolvedValue({ profile: 'hosted', trial: true, signup: true, google_sign_in: true });
  });

  it.each(GOOGLE_ERRORS)('%s is a sentence at the top of both catalogues, not a key in a screen\'s namespace', (key) => {
    for (const tree of [en, ar]) {
      expect(typeof at(tree, key)).toBe('string');
      expect((at(tree, key) as string).length).toBeGreaterThan(20);
      // The place they were first written by mistake: the accounting screen's own errors, where the sign-in screen never looks.
      expect(at(tree, key.replace('errors.', 'accounting.events.errors.'))).toBeUndefined();
    }
  });

  it('shows the sentence for the refusal, not the key', async () => {
    await switchLanguage('en');
    renderAnonymous(<Login />, '/login?google_error=errors.google_sign_in_expired');
    const sentence = t('errors.google_sign_in_expired');
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(screen.queryByText('errors.google_sign_in_expired')).toBeNull();
  });

  it('shows it in Arabic too', async () => {
    await switchLanguage('ar');
    renderAnonymous(<Login />, '/login?google_error=errors.google_account_unknown');
    const sentence = t('errors.google_account_unknown');
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(screen.queryByText('errors.google_account_unknown')).toBeNull();
    await switchLanguage('en');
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
