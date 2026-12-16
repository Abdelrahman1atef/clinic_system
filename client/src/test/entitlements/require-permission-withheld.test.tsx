import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { Route } from 'react-router-dom';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import RequirePermission from '../../components/RequirePermission';

/**
 * #103: `/billing/accounting` is guarded by `accounting:setup`, which the clinic's plan withholds, so the owner was sent to the
 * dashboard silently - and that screen is the only one that can create the accounting book, so on a read-only plan nothing
 * could create it. #84's rule, one screen over: the screen stays reachable and says why it is closed, instead of vanishing.
 */
const user = (withheld: string[], permissions: string[]) => ({ ...adminUser, permissions, withheld_permissions: withheld });
const without = (...pairs: string[]) => adminUser.permissions.filter((p) => !pairs.includes(p));
const dashboard = <Route path="/dashboard" element={<p>dashboard page</p>} />;

describe('a route whose permission the plan withholds (#103)', () => {
  it('says so on the screen instead of redirecting to the dashboard', () => {
    renderPage(
      <RequirePermission permission="accounting:setup">
        <p>the accounting screen</p>
      </RequirePermission>,
      { route: '/billing/accounting', path: '/billing/accounting', user: user(['accounting:setup'], without('accounting:setup')), extraRoutes: dashboard },
    );
    expect(screen.getByRole('heading', { name: 'Not included in your clinic plan' })).toBeInTheDocument();
    expect(screen.getByText(/Ask your clinic's owner about the plan/)).toBeInTheDocument();
    expect(screen.queryByText('the accounting screen')).toBeNull();
    expect(screen.queryByText('dashboard page')).toBeNull();
    expect(screen.getByRole('link', { name: 'Go to the dashboard' })).toHaveAttribute('href', '/dashboard');
  });

  it('still redirects when the grant is simply not held', async () => {
    renderPage(
      <RequirePermission permission="accounting:setup">
        <p>the accounting screen</p>
      </RequirePermission>,
      { route: '/billing/accounting', path: '/billing/accounting', user: user([], without('accounting:setup')), extraRoutes: dashboard },
    );
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(screen.queryByText('Not included in your clinic plan')).toBeNull();
  });

  it('redirects when one of several permissions is withheld but another is missing outright', async () => {
    renderPage(
      <RequirePermission permission={['accounting:setup', 'accounting:read']}>
        <p>the accounting screen</p>
      </RequirePermission>,
      { route: '/billing/accounting', path: '/billing/accounting', user: user(['accounting:setup'], without('accounting:setup', 'accounting:read')), extraRoutes: dashboard },
    );
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
  });
});
