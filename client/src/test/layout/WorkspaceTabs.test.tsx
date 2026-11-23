import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { Route } from 'react-router-dom';
import WorkspaceLayout from '../../layout/WorkspaceTabs';
import Sidebar from '../../layout/Sidebar';
import { WaitingList } from '../../components/dashboard/WaitingList';
import * as waitlistApi from '../../api/waitlist';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';

vi.mock('../../api/waitlist', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/waitlist')>();
  return { ...actual, list: vi.fn() };
});

const page = (label: string) => <p>{label}</p>;
const workspace = (route: string, user = adminUser) =>
  renderPage(<WorkspaceLayout />, {
    route,
    path: '/',
    user,
    extraRoutes: (
      <Route element={<WorkspaceLayout />}>
        {['/dashboard', '/appointments', '/today', '/waitlist', '/follow-ups', '/encounters'].map((to) => (
          <Route key={to} path={to} element={page(`page ${to}`)} />
        ))}
      </Route>
    ),
  });

/** Reception walk (owner request 2026-10-19): Dashboard, Appointments, Waitlist, Follow-ups and Visits are one place. */
describe('dashboard workspace', () => {
  beforeEach(() => {
    vi.mocked(waitlistApi.list).mockReset().mockResolvedValue([]);
  });

  it('shows the five tabs across the top with the current one marked', () => {
    workspace('/waitlist');
    const tabs = screen.getByRole('navigation', { name: 'Workspace' });
    expect(within(tabs).getAllByRole('link').map((a) => a.textContent)).toEqual(['Dashboard', 'Appointments', 'Waitlist', 'Follow-ups', 'Visits']);
    expect(within(tabs).getByRole('link', { name: 'Waitlist' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('page /waitlist')).toBeInTheDocument();
  });

  it('treats the Today board as the Appointments tab', () => {
    workspace('/today');
    expect(within(screen.getByRole('navigation', { name: 'Workspace' })).getByRole('link', { name: 'Appointments' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows only the tabs the role may open, and no bar for a single tab', () => {
    const accountant = { ...adminUser, roles: ['accountant'], permissions: ['reports:read', 'invoices:read', 'payments:read'] };
    workspace('/dashboard', accountant as typeof adminUser);
    expect(screen.queryByRole('navigation', { name: 'Workspace' })).not.toBeInTheDocument();
  });

  it('keeps one sidebar entry, current on every workspace page', () => {
    renderPage(<Sidebar collapsed={false} wide drawerOpen={false} onDrawerClose={() => {}} />, { route: '/follow-ups', path: '/follow-ups' });
    const nav = screen.getByRole('complementary', { name: 'Main menu' });
    for (const gone of ['Appointments', 'Waitlist', 'Follow-ups', 'Visits']) expect(within(nav).queryByRole('link', { name: gone })).not.toBeInTheDocument();
    // 068: the current entry takes the rail's own fill.
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).toHaveClass('bg-rail-active');
  });

  it('the waiting room links to the appointment waitlist with its count', async () => {
    vi.mocked(waitlistApi.list).mockResolvedValue([{ id: 'w1' }, { id: 'w2' }] as waitlistApi.WaitlistEntry[]);
    const board = { data: null, loading: false, error: null, updatedAt: null, refresh: vi.fn() };
    renderPage(<WaitingList board={board as never} onOpen={vi.fn()} />, { route: '/dashboard', path: '/dashboard' });
    const link = await screen.findByRole('link', { name: 'Appointment waitlist (2)' });
    expect(link).toHaveAttribute('href', '/waitlist');
    expect(waitlistApi.list).toHaveBeenCalledWith('waiting');
  });
});
