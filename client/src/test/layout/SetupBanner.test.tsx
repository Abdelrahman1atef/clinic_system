import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import SetupBanner from '../../layout/SetupBanner';
import * as onboardingApi from '../../api/onboarding';
import { notifySetupChanged } from '../../components/setup/setupSignal';
import { renderPage } from '../render';
import { adminUser, receptionistUser } from '../mocks/api';
import { switchLanguage } from '../setup';

/** 049 (MVP v1.47 §5 SR7): the *Finish setup* bar over every screen while a required step is open. */
vi.mock('../../api/onboarding');

const notReady = (left: number): onboardingApi.Onboarding => ({
  ready: false,
  hidden: false,
  signup_at: null,
  first_appointment_at: null,
  minutes_to_first_appointment: null,
  items: [
    { key: 'provider', required: true, done: left < 3, path: '/admin/users' },
    { key: 'consultation_fees', required: true, done: left < 2, path: '/admin/billing' },
    { key: 'billing', required: true, done: left < 1, path: '/admin/billing' },
    { key: 'hours', required: true, done: true, path: '/admin/branch' },
    { key: 'messaging', required: false, done: false, path: '/admin/communication' },
  ],
});
const ready: onboardingApi.Onboarding = { ...notReady(0), ready: true };

describe('<SetupBanner>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(onboardingApi.onboarding).mockReset();
  });

  it('counts the required steps left and links to the dashboard\'s card', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(notReady(2));
    renderPage(<SetupBanner />, { route: '/patients', path: '/patients' });
    expect(await screen.findByText(/Your clinic is not ready — 2 required steps are left/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Finish setup' })).toHaveAttribute('href', '/dashboard#setup');
  });

  it('goes away by itself once the steps are done (read again after a setup save)', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValueOnce(notReady(1)).mockResolvedValue(ready);
    renderPage(<SetupBanner />, { route: '/patients', path: '/patients' });
    expect(await screen.findByText(/1 required step is left/)).toBeInTheDocument();
    act(() => notifySetupChanged());
    await waitFor(() => expect(screen.queryByTestId('setup-banner')).not.toBeInTheDocument());
  });

  it('is not shown on the dashboard (the card is there), on a read-only clinic, nor to who cannot fix it', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(notReady(3));
    const { unmount } = renderPage(<SetupBanner />, { route: '/dashboard', path: '/dashboard' });
    await waitFor(() => expect(onboardingApi.onboarding).toHaveBeenCalled());
    expect(screen.queryByTestId('setup-banner')).not.toBeInTheDocument();
    unmount();

    const suspended = { ...adminUser, organization: { id: 'org1', name: 'Clinic', banner: 'suspended' } };
    const second = renderPage(<SetupBanner />, { route: '/patients', path: '/patients', user: suspended as typeof adminUser });
    await waitFor(() => expect(onboardingApi.onboarding).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('setup-banner')).not.toBeInTheDocument();
    second.unmount();

    vi.mocked(onboardingApi.onboarding).mockClear();
    renderPage(<SetupBanner />, { route: '/patients', path: '/patients', user: receptionistUser });
    expect(onboardingApi.onboarding).not.toHaveBeenCalled();
    expect(screen.queryByTestId('setup-banner')).not.toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(notReady(2));
    renderPage(<SetupBanner />, { route: '/patients', path: '/patients' });
    expect(await screen.findByText(/بقيت خطوتان لازمتان/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'أكمل الإعداد' })).toBeInTheDocument();
  });
});
