import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, Routes, Route, useLocation } from 'react-router-dom';
import Signup from '../../pages/Signup';
import SignupVerify from '../../pages/SignupVerify';
import Login from '../../pages/Login';
import * as publicApi from '../../api/public';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../components/ui/Toast';
import { adminUser, makeApiError } from '../mocks/api';
import { ApiError } from '../../api/client';
import { switchLanguage, t } from '../setup';

/** 031 (MVP v1.26 §26 G21; spec US4): the clinic app's sign-up and the e-mailed link. */
vi.mock('../../api/public', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/public')>();
  return { ...actual, specialties: vi.fn(), signupOptions: vi.fn(), solvedPow: vi.fn(), signup: vi.fn(), resendSignup: vi.fn(), verifySignup: vi.fn() };
});

const POW = { id: 'p', salt: 's', challenge: 'c', max_number: 10, expires_at: 1, signature: 'x', number: 3 };
const REGISTRY: publicApi.PublicSpecialty[] = [
  { slug: 'dentistry', name: 'Dentistry', name_ar: 'طب الأسنان', status: 'available', parent: null, sort_order: 1 },
  { slug: 'periodontics', name: 'Periodontics', name_ar: 'علاج اللثة', status: 'partial', parent: 'dentistry', sort_order: 2 },
  { slug: 'dermatology', name: 'Dermatology', name_ar: 'الجلدية', status: 'requested', parent: null, sort_order: 3 },
];

const FactorProbe = () => <p>factor setup {(useLocation().state as { challenge_token?: string } | null)?.challenge_token}</p>;

const renderAt = (entry: string) =>
  render(
    <AuthProvider bootstrap={null}>
      <ToastProvider>
        <RouterProvider
          router={createMemoryRouter(
            [
              {
                path: '*',
                element: (
                  <Routes>
                    <Route path="/signup" element={<Signup />} />
                    <Route path="/signup/verify" element={<SignupVerify />} />
                    <Route path="/login" element={<Login />} />
                    <Route path="/dashboard" element={<p>dashboard page</p>} />
                    <Route path="/factor-setup" element={<FactorProbe />} />
                  </Routes>
                ),
              },
            ],
            { initialEntries: [entry] }
          )}
        />
      </ToastProvider>
    </AuthProvider>
  );

const fill = async () => {
  await userEvent.type(screen.getByLabelText(/Clinic name/), 'Bright Smile');
  await userEvent.type(screen.getByLabelText(/First name/), 'Huda');
  await userEvent.type(screen.getByLabelText(/Last name/), 'Saleh');
  await userEvent.type(screen.getByLabelText(/Work e-mail/), 'huda@bright.test');
  await userEvent.type(screen.getByLabelText(/Mobile number/), '0503334455');
  await userEvent.type(screen.getByLabelText(/^Password/), 'Clinic-Pass9');
  await userEvent.type(screen.getByLabelText(/City/), 'Riyadh');
  // 049 (MVP v1.47 §5 SR8): "Do you also treat patients?" — answered, never preselected.
  await userEvent.click(screen.getByRole('radio', { name: 'Yes' }));
};

describe('<Signup>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(publicApi.specialties).mockResolvedValue(REGISTRY);
    vi.mocked(publicApi.signupOptions).mockResolvedValue({ terms_version: '2026-10-19', link_hours: 24 });
    vi.mocked(publicApi.solvedPow).mockResolvedValue(POW);
    vi.mocked(publicApi.signup).mockReset();
    vi.mocked(publicApi.resendSignup).mockReset();
  });

  it('offers only specialties a clinic can start with, pre-fills ?s= and sends the form with the terms version and the puzzle', async () => {
    vi.mocked(publicApi.signup).mockResolvedValue({ status: 'check_email' });
    renderAt('/signup?s=periodontics');
    const specialty = await screen.findByLabelText(/^Specialty/);
    expect(specialty).toHaveValue('periodontics');
    const options = Array.from((specialty as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual(expect.arrayContaining(['dentistry', 'periodontics']));
    expect(options).not.toContain('dermatology');

    await fill();
    await userEvent.click(screen.getByLabelText(/I accept the/));
    await userEvent.click(screen.getByRole('button', { name: 'Create my clinic' }));
    await waitFor(() =>
      expect(publicApi.signup).toHaveBeenCalledWith(
        expect.objectContaining({ clinic_name: 'Bright Smile', email: 'huda@bright.test', country: 'SA', specialty: 'periodontics', terms_version: '2026-10-19', accept_terms: true, language: 'en', owner_is_provider: true }),
        POW
      )
    );
    expect(await screen.findByRole('heading', { name: 'Check your e-mail' })).toBeInTheDocument();
    expect(screen.getByText(/huda@bright\.test/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Send a new link' }));
    await waitFor(() => expect(publicApi.resendSignup).toHaveBeenCalledWith('huda@bright.test', POW));
    expect(await screen.findByText(/a new link is on its way/)).toBeInTheDocument();
  });

  it('turns a specialty that is not ready into Request my specialty on the public site', async () => {
    renderAt('/signup?s=dermatology&lang=en');
    const link = await screen.findByRole('link', { name: 'Request my specialty' });
    expect(link.getAttribute('href')).toMatch(/\/en\/specialties\/request\/\?s=dermatology$/);
    expect(screen.getByLabelText(/^Specialty/)).toHaveValue('');
  });

  it('shows server field errors and sends an existing e-mail to sign in', async () => {
    vi.mocked(publicApi.signup).mockRejectedValueOnce(makeApiError(400, 'Validation failed', { password: 'This password is too common' }));
    renderAt('/signup');
    await screen.findByLabelText(/^Specialty/);
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Create my clinic' }));
    expect(await screen.findByText('This password is too common')).toBeInTheDocument();

    vi.mocked(publicApi.signup).mockResolvedValueOnce({ status: 'sign_in_instead' });
    await userEvent.click(screen.getByRole('button', { name: 'Create my clinic' }));
    expect(await screen.findByText(/already has an account/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Sign in' }));
    // 064: sign-in carries the address into the sign-in-name field, where an address still works.
    expect(await screen.findByLabelText(/^Username/)).toHaveValue('huda@bright.test');
  });

  // 049 (MVP v1.47 §5 SR8, §26 G21): the Owner who treats patients is a provider from the start — the question has no default.
  it('asks "Do you also treat patients?" with nothing chosen, refuses to send without an answer, and sends a No as false', async () => {
    vi.mocked(publicApi.signup).mockResolvedValue({ status: 'check_email' });
    renderAt('/signup?s=periodontics');
    await screen.findByLabelText(/^Specialty/);
    const yes = screen.getByRole('radio', { name: 'Yes' });
    const no = screen.getByRole('radio', { name: 'No' });
    expect(yes).toHaveAttribute('aria-checked', 'false');
    expect(no).toHaveAttribute('aria-checked', 'false');

    await userEvent.type(screen.getByLabelText(/Clinic name/), 'Bright Smile');
    await userEvent.click(screen.getByLabelText(/I accept the/));
    await userEvent.click(screen.getByRole('button', { name: 'Create my clinic' }));
    expect(await screen.findByText('Choose whether you also treat patients.')).toBeInTheDocument();
    expect(publicApi.signup).not.toHaveBeenCalled();

    await userEvent.click(no);
    await userEvent.click(screen.getByRole('button', { name: 'Create my clinic' }));
    await waitFor(() => expect(publicApi.signup).toHaveBeenCalledWith(expect.objectContaining({ owner_is_provider: false }), POW));
  });

  it('says sign-up is closed when the API has it switched off', async () => {
    vi.mocked(publicApi.signupOptions).mockRejectedValue(makeApiError(404, 'Sign-up is not available'));
    renderAt('/signup');
    expect(await screen.findByText(/Sign-up is closed/)).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderAt('/signup');
    expect(await screen.findByRole('heading', { name: 'ابدأ تجربتك المجانية' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'أنشئ عيادتي' })).toBeInTheDocument();
  });
});

describe('<SignupVerify>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(publicApi.verifySignup).mockReset();
    vi.mocked(publicApi.solvedPow).mockResolvedValue(POW);
  });

  it('signs the new Owner in and opens the dashboard', async () => {
    vi.mocked(publicApi.verifySignup).mockResolvedValue({ user: adminUser, support: null });
    renderAt('/signup/verify?token=good-1');
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(publicApi.verifySignup).toHaveBeenCalledTimes(1);
  });

  it('sends an Owner who needs a second factor to set it up', async () => {
    vi.mocked(publicApi.verifySignup).mockResolvedValue({ challenge: 'factor_setup', challenge_token: 'ch-1', expires_in: 600 });
    renderAt('/signup/verify?token=good-2');
    expect(await screen.findByText('factor setup ch-1')).toBeInTheDocument();
  });

  it('offers a new link for a used or expired one', async () => {
    vi.mocked(publicApi.verifySignup).mockRejectedValue(makeApiError(400, 'invalid'));
    vi.mocked(publicApi.resendSignup).mockResolvedValue();
    renderAt('/signup/verify?token=old-1');
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Work e-mail/), 'huda@bright.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send a new link' }));
    await waitFor(() => expect(publicApi.resendSignup).toHaveBeenCalledWith('huda@bright.test', POW));
  });

  // F1/F2 (planner 2026-11-03): a link that was used before must not greet a signed-out visitor with "Your clinic is ready" - it says the
  // link was already used and offers sign-in; the same words cover an address that already has an account.
  it.each([['already_verified' as const], ['sign_in_instead' as const]])('says a used link was already used and offers sign-in (%s)', async (status) => {
    vi.mocked(publicApi.verifySignup).mockResolvedValue({ status });
    renderAt('/signup/verify?token=used-1');
    expect(await screen.findByRole('heading', { name: 'This link was already used' })).toBeInTheDocument();
    expect(screen.queryByText(/Your clinic is ready/)).not.toBeInTheDocument();
    expect(screen.getByText(/Sign in with the e-mail address and password you chose/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });

  // 079 WP-24 T138-02: a link that ran out is not a link that never was. The page branches on the refusal's code, never on its wording, and says the
  // sign-up survived while offering the way back - the same form, different words.
  it('says an expired link kept the sign-up, and offers a new one', async () => {
    vi.mocked(publicApi.verifySignup).mockRejectedValue(new ApiError(400, 'errors.validation_error', { token: 'This link has expired' }, undefined, undefined,
      undefined, [{ field: 'token', message: 'This link has expired', code: 'signup_link_expired' }]));
    renderAt('/signup/verify?token=expired-2');
    expect(await screen.findByRole('heading', { name: 'Your link has expired - your sign-up has not' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'This link no longer works' })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Work e-mail/), 'late@clinic.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send a new link' }));
    await waitFor(() => expect(publicApi.resendSignup).toHaveBeenCalledWith('late@clinic.test', POW));
  });

  it('answers an expired or unknown link with the new-link form, not the used-link message', async () => {
    vi.mocked(publicApi.verifySignup).mockRejectedValue(makeApiError(400, 'errors.signup_token_invalid'));
    renderAt('/signup/verify?token=expired-1');
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeInTheDocument();
    expect(screen.queryByText('This link was already used')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send a new link' })).toBeInTheDocument();
  });
});

describe('<Signup> password visibility', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(publicApi.specialties).mockResolvedValue(REGISTRY);
    vi.mocked(publicApi.signupOptions).mockResolvedValue({ terms_version: '2026-10-19', link_hours: 24 });
    vi.mocked(publicApi.solvedPow).mockResolvedValue(POW);
  });

  it('starts hidden and reveals the password with its own control', async () => {
    renderAt('/signup');
    await screen.findByLabelText(/^Specialty/);
    const password = screen.getByLabelText(/^Password/) as HTMLInputElement;
    expect(password.type).toBe('password');
    await userEvent.type(password, 'Clinic-Pass9');
    await userEvent.click(screen.getByRole('button', { name: t('ui.input.show_password') }));
    expect(password.type).toBe('text');
    expect(password.value).toBe('Clinic-Pass9');
    expect(screen.getByRole('button', { name: t('ui.input.hide_password') })).toBeInTheDocument();
  });
});
