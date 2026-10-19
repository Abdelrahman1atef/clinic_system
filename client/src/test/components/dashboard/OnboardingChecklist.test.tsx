import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OnboardingChecklist } from '../../../components/dashboard/OnboardingChecklist';
import * as onboardingApi from '../../../api/onboarding';
import { renderPage } from '../../render';
import { adminUser, doctorUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';

/** 031 (MVP v1.26 §26 G22; spec US5): the new clinic's checklist on the dashboard. */
vi.mock('../../../api/onboarding');

const item = (key: onboardingApi.OnboardingItemKey, done: boolean, required = true, path = `/admin/${key}`): onboardingApi.OnboardingItem => ({ key, done, required, path });
const KEYS: onboardingApi.OnboardingItemKey[] = ['profile', 'hours', 'rooms', 'services', 'staff', 'billing', 'first_patient', 'first_appointment'];
const state = (over: Partial<onboardingApi.Onboarding> = {}, done = false): onboardingApi.Onboarding => ({
  hidden: false,
  signup_at: '2026-10-19T08:00:00.000Z',
  first_appointment_at: null,
  minutes_to_first_appointment: null,
  items: [...KEYS.map((k) => item(k, done, true, k === 'first_patient' ? '/patients/new' : `/admin/${k}`)), item('messaging', false, false, '/admin/communication')],
  ...over,
});

describe('<OnboardingChecklist>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(onboardingApi.onboarding).mockReset();
    vi.mocked(onboardingApi.hideOnboarding).mockReset();
  });

  it('lists every step with a link to its screen and the progress, without Hide while required steps are open', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state());
    renderPage(<OnboardingChecklist />);
    expect(await screen.findByText('Get your clinic ready')).toBeInTheDocument();
    expect(screen.getByText('0 of 9 done')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Register your first patient/ })).toHaveAttribute('href', '/patients/new');
    expect(screen.getByRole('link', { name: /Connect WhatsApp or SMS/ })).toHaveTextContent('(optional)');
    expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
  });

  it('hides once the required steps are done (messaging optional)', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state({}, true));
    vi.mocked(onboardingApi.hideOnboarding).mockResolvedValue({ hidden: true });
    renderPage(<OnboardingChecklist />);
    expect(await screen.findByText('8 of 9 done')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(screen.queryByText('Get your clinic ready')).not.toBeInTheDocument());
    expect(onboardingApi.hideOnboarding).toHaveBeenCalledTimes(1);
  });

  it('stays away for a clinic created before sign-up existed, once hidden, and without Organization Read', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state({ signup_at: null }));
    const { unmount } = renderPage(<OnboardingChecklist />);
    await waitFor(() => expect(onboardingApi.onboarding).toHaveBeenCalled());
    expect(screen.queryByTestId('onboarding-checklist')).not.toBeInTheDocument();
    unmount();

    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state({ hidden: true }));
    renderPage(<OnboardingChecklist />, { user: adminUser });
    await waitFor(() => expect(onboardingApi.onboarding).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('onboarding-checklist')).not.toBeInTheDocument();

    vi.mocked(onboardingApi.onboarding).mockClear();
    renderPage(<OnboardingChecklist />, { user: doctorUser });
    expect(onboardingApi.onboarding).not.toHaveBeenCalled();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state());
    renderPage(<OnboardingChecklist />);
    expect(await screen.findByText('جهّز عيادتك')).toBeInTheDocument();
    expect(screen.getByText('احجز أول موعد')).toBeInTheDocument();
  });
});
