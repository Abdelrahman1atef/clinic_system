import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { usePermissions } from '../../hooks/usePermissions';
import RequirePermission from '../../components/RequirePermission';
import { renderPage } from '../render';
import { adminUser, doctorUser, ownerNonProvider } from '../mocks/api';
import { Route } from 'react-router-dom';

const Probe = () => {
  const { can, canAny, roleLabel } = usePermissions();
  return (
    <div>
      <p>{`create:${can('patients', 'create')}`}</p>
      <p>{`read:${can('patients', 'read')}`}</p>
      <p>{`any:${canAny(['users:read', 'patients:read'])}`}</p>
      <p>{`role:${roleLabel}`}</p>
    </div>
  );
};

const ScopeProbe = () => {
  const { canFully, isApprover, isProvider } = usePermissions();
  return (
    <div>
      <p>{`fully:${canFully('encounters', 'update')}`}</p>
      <p>{`approver:${isApprover}`}</p>
      <p>{`provider:${isProvider}`}</p>
    </div>
  );
};

describe('usePermissions — scope, approver, provider (013 R6)', () => {
  it('a doctor holds encounters:update with own scope only', () => {
    renderPage(<ScopeProbe />, { user: doctorUser });
    expect(screen.getByText('fully:false')).toBeInTheDocument();
    expect(screen.getByText('approver:false')).toBeInTheDocument();
    expect(screen.getByText('provider:true')).toBeInTheDocument();
  });

  it('an owner holds it with full scope; a non-provider owner is still an approver', () => {
    renderPage(<ScopeProbe />, { user: ownerNonProvider });
    expect(screen.getByText('fully:true')).toBeInTheDocument();
    expect(screen.getByText('approver:true')).toBeInTheDocument();
    expect(screen.getByText('provider:false')).toBeInTheDocument();
  });

  it('falls back to the approver roles for a session stored before scopes existed', () => {
    renderPage(<ScopeProbe />, { user: { ...adminUser, scopes: undefined } });
    expect(screen.getByText('fully:true')).toBeInTheDocument();
    renderPage(<ScopeProbe />, { user: { ...doctorUser, scopes: undefined } });
    expect(screen.getAllByText('fully:false').length).toBeGreaterThan(0);
  });
});

describe('usePermissions / <RequirePermission>', () => {
  it('answers from the login payload', () => {
    renderPage(<Probe />, { user: doctorUser });
    expect(screen.getByText('create:false')).toBeInTheDocument();
    expect(screen.getByText('read:true')).toBeInTheDocument();
    expect(screen.getByText('any:true')).toBeInTheDocument();
    expect(screen.getByText('role:Doctor')).toBeInTheDocument();
  });

  it('redirects a user without the permission to the dashboard', async () => {
    renderPage(
      <RequirePermission permission="users:read">
        <p>secret</p>
      </RequirePermission>,
      { route: '/admin/users', path: '/admin/users', user: doctorUser, extraRoutes: <Route path="/dashboard" element={<p>dashboard page</p>} /> }
    );
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(screen.queryByText('secret')).toBeNull();
  });

  it('renders the page when the permission is held', () => {
    renderPage(
      <RequirePermission permission="users:read">
        <p>secret</p>
      </RequirePermission>,
      { route: '/admin/users', path: '/admin/users' }
    );
    expect(screen.getByText('secret')).toBeInTheDocument();
  });
});
