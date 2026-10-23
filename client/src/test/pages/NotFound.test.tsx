import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { AppRoutes } from '../../App';
import { renderPage } from '../render';
import { receptionistUser } from '../mocks/api';
import { switchLanguage } from '../setup';

/** Final walk 2026-10-23: an unknown address showed a blank page — it now says "Page not found" inside the app shell. */
vi.mock('../../api/onboarding', () => ({ onboarding: vi.fn(() => Promise.resolve({ hidden: false, signup_at: null, first_appointment_at: null, minutes_to_first_appointment: null, items: [] })), hideOnboarding: vi.fn() }));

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
