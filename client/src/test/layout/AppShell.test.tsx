import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../components/ui';
import AppShell from '../../layout/AppShell';
import { NAV_SECTIONS } from '../../layout/navigation';
import { adminUser, doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import * as authApi from '../../api/auth';

vi.mock('../../api/auth');

const renderShell = (route = '/patients', user = adminUser) => {
  localStorage.setItem('token', 't');
  localStorage.setItem('user', JSON.stringify(user));
  return render(
    <AuthProvider>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path="/" element={<AppShell />}>
              <Route path="dashboard" element={<p>dash</p>} />
              <Route path="patients" element={<p>patients page</p>} />
              <Route path="admin/users" element={<p>users page</p>} />
              <Route path="admin/org" element={<p>org page</p>} />
            </Route>
            <Route path="/login" element={<p>login page</p>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </AuthProvider>
  );
};

describe('<AppShell>', () => {
  it('renders every configured nav item under its section label and highlights the current route', () => {
    renderShell('/patients');
    for (const section of NAV_SECTIONS) {
      expect(screen.getByText(section.labelKey === 'nav.main' ? 'Main' : 'Administration')).toBeInTheDocument();
    }
    const active = screen.getByRole('link', { name: /Patients/ });
    expect(active).toHaveAttribute('aria-current', 'page');
    expect(active.className).toContain('inset-bar-start');
    expect(screen.getByRole('link', { name: /Dashboard/ })).not.toHaveAttribute('aria-current');
    expect(screen.getByText('patients page')).toBeInTheDocument();
  });

  it('shows the signed-in user and role in the profile block and offers logout (revoking the session on the API)', async () => {
    vi.mocked(authApi.logout).mockResolvedValue();
    localStorage.setItem('refresh_token', 'r1');
    renderShell('/dashboard');
    expect(screen.getByText('Admin User')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(authApi.logout).toHaveBeenCalledWith('r1', false);
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('refresh_token')).toBeNull();
  });

  it('signs out of every device after confirming (013 B005-1)', async () => {
    vi.mocked(authApi.logout).mockResolvedValue();
    localStorage.setItem('refresh_token', 'r1');
    renderShell('/dashboard');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out of all devices' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign out of all devices' });
    expect(dialog).toHaveTextContent('including this one');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out of all devices' }));
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(authApi.logout).toHaveBeenCalledWith('r1', true);
    expect(localStorage.getItem('refresh_token')).toBeNull();
  });

  it('labels the user by role and lists several roles', () => {
    renderShell('/dashboard', { ...adminUser, roles: ['doctor', 'admin'] });
    expect(screen.getByText('Doctor, Admin')).toBeInTheDocument();
  });

  it('falls back to provider/staff when the user has no roles yet', () => {
    renderShell('/dashboard', { ...adminUser, roles: [], is_provider: true });
    expect(screen.getByText('Provider')).toBeInTheDocument();
  });

  it('hides navigation the user has no permission for (spec §20)', () => {
    renderShell('/dashboard', doctorUser);
    expect(screen.queryByText('Administration')).toBeNull();
    expect(screen.queryByRole('link', { name: /Users/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Roles/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Patients/ })).toBeInTheDocument();
    expect(screen.getByText('Doctor')).toBeInTheDocument();
  });

  it('shows the treatment plans sidebar entry only with treatment_plans:read (T049)', () => {
    renderShell('/dashboard', doctorUser);
    expect(screen.queryByRole('link', { name: /Treatment plans/ })).toBeNull();
    cleanup();

    const withGrant = { ...doctorUser, permissions: [...doctorUser.permissions, 'treatment_plans:read'] };
    renderShell('/dashboard', withGrant);
    expect(screen.getByRole('link', { name: /Treatment plans/ })).toBeInTheDocument();
  });

  it('uses the layout tokens for sidebar width and header height', () => {
    renderShell();
    expect(screen.getByRole('complementary').className).toContain('w-sidebar');
    expect(screen.getByRole('banner').className).toContain('h-header');
  });

  it('flips direction and relabels when the language toggle is used', async () => {
    renderShell('/dashboard');
    expect(document.documentElement.dir).toBe('ltr');
    fireEvent.click(screen.getByRole('button', { name: 'Language' }));
    await screen.findByText('الرئيسية');
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('link', { name: /لوحة القيادة/ })).toHaveAttribute('aria-current', 'page');
    await switchLanguage('en');
  });
});
