import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../components/ui';
import AppShell from '../../layout/AppShell';
import { NAV_SECTIONS } from '../../layout/navigation';
import { adminUser } from '../mocks/api';
import { switchLanguage } from '../setup';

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

  it('shows the signed-in user and role in the profile block and offers logout', () => {
    renderShell('/dashboard');
    expect(screen.getByText('Admin User')).toBeInTheDocument();
    expect(screen.getByText('Staff')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));
    expect(screen.getByText('login page')).toBeInTheDocument();
    expect(localStorage.getItem('token')).toBeNull();
  });

  it('labels a provider by role', () => {
    renderShell('/dashboard', { ...adminUser, is_provider: true });
    expect(screen.getByText('Provider')).toBeInTheDocument();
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
