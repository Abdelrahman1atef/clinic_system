import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Sidebar from '../../layout/Sidebar';
import UserMenu from '../../layout/UserMenu';
import { BillAlertsProvider } from '../../components/billing/BillAlerts';
import * as billingApi from '../../api/billing';
import * as authApi from '../../api/auth';
import { flushPreferences, getPreference } from '../../preferences/store';
import { adminUser, doctorUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/billing', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/billing')>()), toCollect: vi.fn() }));
vi.mock('../../api/auth');
vi.mock('../../components/appointments/callSound', () => ({ playChime: vi.fn(), unlockSound: vi.fn(), noteInteraction: vi.fn(), hasInteracted: () => true }));

const deskPermissions = [...adminUser.permissions, 'invoices:read', 'payments:read', 'payments:create'];
const deskUser = { ...adminUser, permissions: deskPermissions, scopes: Object.fromEntries(deskPermissions.map((p) => [p, 'all'])) };

const answer = (count: number): billingApi.ToCollectPage => ({ items: [], count, skip: 0, take: 5, currency: 'SAR', latest: null });

/** 060 (MVP v1.60 §12 rule 40, §6 rule 9; spec US4, FR-005): the Invoices badge and the Bill alert sound switch. */
describe('bill badge and sound switch (060)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(billingApi.toCollect).mockReset();
    vi.mocked(authApi.memberships).mockResolvedValue([]);
  });

  const sidebar = (user: typeof adminUser | typeof deskUser) =>
    renderPage(
      <BillAlertsProvider>
        <Sidebar collapsed={false} wide drawerOpen={false} onDrawerClose={() => undefined} />
      </BillAlertsProvider>,
      { user },
    );

  it('shows the number of bills to collect on the Invoices entry', async () => {
    vi.mocked(billingApi.toCollect).mockResolvedValue(answer(3));
    sidebar(deskUser);
    const badge = await screen.findByTestId('bills-badge');
    expect(badge).toHaveTextContent('3');
    expect(badge).toHaveAccessibleName('3 bills to collect');
  });

  it('shows nothing when there is nothing to collect, and nothing to a user who cannot take payments', async () => {
    vi.mocked(billingApi.toCollect).mockResolvedValue(answer(0));
    const { unmount } = sidebar(deskUser);
    await screen.findByRole('link', { name: /Invoices/ });
    expect(screen.queryByTestId('bills-badge')).toBeNull();
    unmount();
    sidebar(doctorUser);
    await screen.findByRole('navigation');
    expect(billingApi.toCollect).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('bills-badge')).toBeNull();
  });

  it('the user menu switches the chime off and on, kept as the bill_alert_sound preference', async () => {
    vi.mocked(billingApi.toCollect).mockResolvedValue(answer(0));
    const user = userEvent.setup();
    renderPage(
      <BillAlertsProvider>
        <UserMenu />
      </BillAlertsProvider>,
      { user: deskUser },
    );
    await user.click(screen.getByRole('button', { name: /Admin User/ }));
    const toggle = await within(screen.getByRole('dialog')).findByRole('checkbox', { name: 'Bill alert sound' });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(getPreference('bill_alert_sound')).toBe(false);
    await flushPreferences();
  });
});
