import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import TenantStatusBanner from '../../layout/TenantStatusBanner';
import * as authApi from '../../api/auth';
import { TENANT_READ_ONLY_EVENT } from '../../api/client';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';

/**
 * 027 T071 (MVP v1.22 §25 P11–P12, contracts/ui.md): the clinic app's status bar — quiet normally; past due (Owners),
 * suspended (everyone) and cancelled (Owners) each explain themselves; it re-reads the status every minute while it
 * shows and after a refused change; a refused change toasts, a refused background save does not.
 */
const withBanner = (banner: authApi.TenantBanner | null, trial_days_left: number | null = null) => ({
  ...adminUser,
  organization: { id: 'org1', name: 'Test Clinic', name_ar: null, status: 'active' as const, banner, trial_days_left },
});

const status = (banner: authApi.TenantBanner | null) => ({ organization: { id: 'org1', status: 'active' as const, banner } });

describe('<TenantStatusBanner>', () => {
  let tenantStatus: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    await switchLanguage('en');
    tenantStatus = vi.spyOn(authApi, 'tenantStatus').mockResolvedValue(status(null));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders nothing when the clinic has no banner', () => {
    renderPage(<TenantStatusBanner />, { user: withBanner(null) });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(tenantStatus).not.toHaveBeenCalled();
  });

  it.each(['past_due', 'suspended', 'cancelled'] as const)('shows the %s banner from the sign-in payload', (banner) => {
    renderPage(<TenantStatusBanner />, { user: withBanner(banner) });
    expect(screen.getByText(t(`tenant_banner.${banner}`))).toBeInTheDocument();
  });

  it('links an Owner straight to the Subscription page: Choose a plan in a trial, Pay now when past due (032)', () => {
    const owner = (banner: authApi.TenantBanner) => ({ ...withBanner(banner, 9), permissions: [...adminUser.permissions, 'subscription:read', 'subscription:manage'] });
    const trial = renderPage(<TenantStatusBanner />, { user: owner('trial') });
    expect(screen.getByRole('link', { name: t('tenant_banner.choose_plan') })).toHaveAttribute('href', '/admin/subscription');
    trial.unmount();
    renderPage(<TenantStatusBanner />, { user: owner('past_due') });
    expect(screen.getByRole('link', { name: t('tenant_banner.pay_now') })).toHaveAttribute('href', '/admin/subscription');
  });

  it('shows no subscription link without Subscription Manage', () => {
    renderPage(<TenantStatusBanner />, { user: withBanner('past_due') });
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows Owners the days left in a trial, its last day, and the ended notice', () => {
    const { unmount } = renderPage(<TenantStatusBanner />, { user: withBanner('trial', 9) });
    expect(screen.getByText(/Trial — 9 days left/)).toBeInTheDocument();
    unmount();
    const last = renderPage(<TenantStatusBanner />, { user: withBanner('trial', 0) });
    expect(screen.getByText(t('tenant_banner.trial_last_day'))).toBeInTheDocument();
    last.unmount();
    renderPage(<TenantStatusBanner />, { user: withBanner('trial_ended') });
    expect(screen.getByText(/Trial ended — contact us/)).toBeInTheDocument();
  });

  it('says changes and patient reminders are paused when suspended', () => {
    renderPage(<TenantStatusBanner />, { user: withBanner('suspended') });
    expect(screen.getByText(/changes and patient reminders are paused/i)).toBeInTheDocument();
  });

  it('re-reads the status every minute while it shows, and goes away when the clinic is reactivated', async () => {
    vi.useFakeTimers();
    tenantStatus.mockResolvedValue(status(null));
    renderPage(<TenantStatusBanner />, { user: withBanner('suspended') });
    expect(screen.getByText(t('tenant_banner.suspended'))).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(tenantStatus).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(t('tenant_banner.suspended'))).not.toBeInTheDocument();
  });

  it('after a refused change it shows a toast and re-reads the status (a clinic that has just been suspended gets its banner)', async () => {
    tenantStatus.mockResolvedValue(status('suspended'));
    renderPage(<TenantStatusBanner />, { user: withBanner(null) });
    act(() => {
      window.dispatchEvent(new CustomEvent(TENANT_READ_ONLY_EVENT, { detail: { background: false } }));
    });
    expect(await screen.findByText(t('tenant_banner.read_only_toast'))).toBeInTheDocument();
    expect(await screen.findByText(t('tenant_banner.suspended'))).toBeInTheDocument();
    expect(tenantStatus).toHaveBeenCalledTimes(1);
  });

  it('a refused background save (a preference, a read-mark) re-reads the status without a toast', async () => {
    tenantStatus.mockResolvedValue(status('suspended'));
    renderPage(<TenantStatusBanner />, { user: withBanner(null) });
    act(() => {
      window.dispatchEvent(new CustomEvent(TENANT_READ_ONLY_EVENT, { detail: { background: true } }));
    });
    await waitFor(() => expect(tenantStatus).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(t('tenant_banner.read_only_toast'))).not.toBeInTheDocument();
  });

  it('keeps the banner when the status cannot be read', async () => {
    tenantStatus.mockRejectedValue(new Error('offline'));
    renderPage(<TenantStatusBanner />, { user: withBanner('past_due') });
    act(() => {
      window.dispatchEvent(new CustomEvent(TENANT_READ_ONLY_EVENT, { detail: { background: true } }));
    });
    await waitFor(() => expect(tenantStatus).toHaveBeenCalled());
    expect(screen.getByText(t('tenant_banner.past_due'))).toBeInTheDocument();
  });

  it('is in Arabic when the language is Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<TenantStatusBanner />, { user: withBanner('suspended') });
    expect(screen.getByText(/وضع القراءة فقط/)).toBeInTheDocument();
  });
});
