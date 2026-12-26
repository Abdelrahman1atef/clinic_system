import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { AppRoutes } from '../../App';
import { renderPage } from '../render';
import { receptionistUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { makeApiError } from '../mocks/api';

/** Final walk 2026-10-23: an unknown address showed a blank page — it now says "Page not found" inside the app shell. */
vi.mock('../../api/onboarding', () => ({ onboarding: vi.fn(() => Promise.resolve({ hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null, items: [] })), hideOnboarding: vi.fn() }));
vi.mock('../../api/organizations', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/organizations')>()), fetchLogo: vi.fn(async () => { throw makeApiError(404, 'No logo'); }) }));
vi.mock('../../api/alerts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/alerts')>()), alertsApi: { list: vi.fn(async () => ({ count: 0, items: [] })) } }));
vi.mock('../../api/notifications', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/notifications')>()), notificationsApi: { list: vi.fn(async () => ({ items: [], total: 0, skip: 0, take: 10, unread_count: 0, next_cursor: null })), markRead: vi.fn(), markAllRead: vi.fn() } }));
vi.mock('../../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/auth')>()), memberships: vi.fn(async () => []), tenantStatus: vi.fn(async () => ({ status: 'active' })) }));
vi.mock('../../api/dev-clock', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/dev-clock')>()), getClock: vi.fn(async () => { throw new Error('Development clock is not enabled in this fixture'); }) }));

describe('unknown address', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('shows the not-found page with a way back to the dashboard', async () => {
    renderPage(<AppRoutes />, { route: '/admin/branches', path: '*', user: receptionistUser });
    expect(await screen.findByText('Page not found', undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the dashboard' })).toHaveAttribute('href', '/dashboard');
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<AppRoutes />, { route: '/no-such-page', path: '*', user: receptionistUser });
    expect(await screen.findByText('الصفحة غير موجودة', undefined, { timeout: 10000 })).toBeInTheDocument();
  });
});
