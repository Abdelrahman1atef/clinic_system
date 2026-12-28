import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Route } from 'react-router-dom';
import AdminRoles from '../../pages/AdminRoles';
import * as rolesApi from '../../api/roles';
import * as permissionsApi from '../../api/permissions';
import { ToastProvider } from '../../components/ui/Toast';
import { flushRouteCommit, renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/roles');
vi.mock('../../api/permissions');

const catalogue: permissionsApi.CatalogueGroup[] = [
  { resource: 'patients', actions: [{ id: 'p1', action: 'read', qualifiers: [] }, { id: 'p2', action: 'create', qualifiers: [] }, { id: 'p3', action: 'delete', qualifiers: [] }] },
  { resource: 'appointments', actions: [{ id: 'p4', action: 'read', qualifiers: ['own'] }, { id: 'p5', action: 'create', qualifiers: [] }] },
];

const owner: rolesApi.Role = {
  id: 'r-owner', organization_id: 'org1', name: 'Owner', slug: 'owner', description: null, is_system: true, user_count: 1, created_at: '', updated_at: '',
  permissions: [
    { resource: 'patients', action: 'read', scope: 'all' }, { resource: 'patients', action: 'create', scope: 'all' }, { resource: 'patients', action: 'delete', scope: 'all' },
    { resource: 'appointments', action: 'read', scope: 'all' }, { resource: 'appointments', action: 'create', scope: 'all' },
  ],
};
const receptionist: rolesApi.Role = {
  ...owner, id: 'r-reception', name: 'Receptionist', slug: 'receptionist', user_count: 2,
  permissions: [{ resource: 'patients', action: 'read', scope: 'all' }, { resource: 'patients', action: 'create', scope: 'all' }, { resource: 'appointments', action: 'read', scope: 'own' }],
};
const custom: rolesApi.Role = { ...owner, id: 'r-lab', name: 'Lab Tech', slug: 'lab_tech', is_system: false, user_count: 0, permissions: [] };

const renderRoles = () => renderPage(<ToastProvider><AdminRoles /></ToastProvider>, { route: '/admin/roles', path: '/admin/roles' });

describe('<AdminRoles>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(rolesApi.list).mockReset().mockResolvedValue([owner, receptionist, custom]);
    vi.mocked(permissionsApi.list).mockReset().mockResolvedValue(catalogue);
    vi.mocked(rolesApi.setPermissions).mockReset();
    vi.mocked(rolesApi.create).mockReset();
    vi.mocked(rolesApi.remove).mockReset();
  });

  it('shows the owner role read-only with every cell ticked and an info banner', async () => {
    renderRoles();
    expect(await screen.findByText(/always has every permission/)).toBeInTheDocument();
    const toggle = screen.getByRole('checkbox', { name: 'Patients — Delete' });
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    expect(screen.getByText('5 of 5 permissions granted')).toBeInTheDocument();
  });

  it('renders only the available actions and shows a scope selector for qualified grants', async () => {
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('radio', { name: /^Receptionist/ }));
    expect(screen.getByRole('checkbox', { name: 'Patients — Create' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Patients — Delete' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Appointments — Read' })).toBeChecked();
    expect(screen.getByLabelText('Appointments — Read: Scope')).toHaveValue('own');
    expect(screen.queryByText('n/a')).toBeNull();
    expect(screen.getByText('2 users')).toBeInTheDocument();
  });

  // Live walk 2026-10-20 (MVP v1.29 §6 rule 26): another role's table offered the Owner-only *Subscription* row.
  it('offers the Owner-only grants on the Owner role only', async () => {
    vi.mocked(permissionsApi.list).mockResolvedValue([...catalogue, { resource: 'subscription', actions: [{ id: 's1', action: 'read', qualifiers: [] }, { id: 's2', action: 'manage', qualifiers: [] }] }]);
    renderRoles();
    expect(await screen.findByRole('checkbox', { name: 'Subscription — Manage' })).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: /^Receptionist/ }));
    expect(screen.queryByRole('checkbox', { name: /^Subscription/ })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Patients — Create' })).toBeInTheDocument();
  });

  it('filters permissions without removing hidden grants from the draft', async () => {
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('radio', { name: /^Receptionist/ }));
    const search = screen.getByRole('searchbox', { name: 'Search permissions' });
    await userEvent.type(search, 'appointments');
    expect(screen.queryByRole('checkbox', { name: 'Patients — Create' })).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Granted only' }));
    expect(screen.queryByRole('checkbox', { name: 'Appointments — Create' })).toBeNull();
    await userEvent.clear(search);
    expect(screen.getByRole('checkbox', { name: 'Patients — Create' })).toBeChecked();
  });

  it('collapses groups without losing role edits and saves the full draft', async () => {
    vi.mocked(rolesApi.setPermissions).mockImplementation(async (_id, grants) => ({ ...receptionist, permissions: grants }));
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('radio', { name: /^Receptionist/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Patients — Delete' }));
    const group = screen.getByRole('button', { name: /^Patient care/ });
    await userEvent.click(group);
    expect(group).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('checkbox', { name: 'Patients — Delete' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(group).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('checkbox', { name: 'Patients — Delete' })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(rolesApi.setPermissions).toHaveBeenCalledWith(receptionist.id, [
      ...receptionist.permissions, { resource: 'patients', action: 'delete', scope: 'all' },
    ]));
  });

  it('opens matching groups when searching after collapsing all', async () => {
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(screen.queryByRole('checkbox', { name: 'Appointments — Read' })).toBeNull();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search permissions' }), 'appointments');
    expect(screen.getByRole('checkbox', { name: 'Appointments — Read' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Patients — Read' })).toBeNull();
    expect(rolesApi.setPermissions).not.toHaveBeenCalled();
  });

  it('groups clinical content editing grants together and finds them by category', async () => {
    const resources = ['clinical_catalog', 'text_suggestions', 'services', 'drug_catalog', 'visit_documents'];
    vi.mocked(permissionsApi.list).mockResolvedValue([...catalogue, ...resources.map((resource) => ({
      resource, actions: [{ id: resource, action: 'write', qualifiers: [] }],
    }))]);
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('radio', { name: /^Receptionist/ }));
    const group = screen.getByRole('region', { name: /^Clinical content/ });
    expect(within(group).getAllByRole('checkbox')).toHaveLength(5);
    expect(within(group).getByText(/All clinic users can view/)).toBeInTheDocument();
    await userEvent.click(within(group).getByRole('button', { name: /^Clinical content/ }));
    expect(within(group).queryByRole('checkbox')).toBeNull();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search permissions' }), 'clinical content');
    expect(within(group).getAllByRole('checkbox')).toHaveLength(5);
    expect(screen.queryByRole('checkbox', { name: 'Patients — Read' })).toBeNull();
  });

  it('saves edited permissions as the full grant list', async () => {
    vi.mocked(rolesApi.setPermissions).mockResolvedValue({ ...receptionist, permissions: receptionist.permissions.filter((p) => p.action !== 'create') });
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('radio', { name: /^Receptionist/ }));
    const save = screen.getByRole('button', { name: 'Save Changes' });
    expect(save).toBeDisabled(); // nothing changed yet
    await userEvent.click(screen.getByRole('checkbox', { name: 'Patients — Create' }));
    await userEvent.selectOptions(screen.getByLabelText('Appointments — Read: Scope'), 'all');
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() =>
      expect(rolesApi.setPermissions).toHaveBeenCalledWith('r-reception', [
        { resource: 'patients', action: 'read', scope: 'all' },
        { resource: 'appointments', action: 'read', scope: 'all' },
      ])
    );
    expect(await screen.findByText('Permissions saved')).toBeInTheDocument();
  });

  it('creates a custom role from the modal and selects it', async () => {
    vi.mocked(rolesApi.create).mockResolvedValue({ ...custom, id: 'r-new', name: 'Hygienist', slug: 'hygienist' });
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('button', { name: 'New role' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Role name/), 'Hygienist');
    // 014 S003-3a: the slug followed the name.
    expect(within(dialog).getByLabelText(/^Slug/)).toHaveValue('hygienist');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(rolesApi.create).toHaveBeenCalledWith({ name: 'Hygienist', slug: 'hygienist', description: undefined }));
    expect(await screen.findByText('Role created')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'hygienist' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('0 of 5 permissions granted')).toBeInTheDocument();
  });

  it('sends copy_from_role_id only when a source role is chosen, and shows the copied grants (S003-3b)', async () => {
    const copied = { ...custom, id: 'r-copy', name: 'Front Desk', slug: 'front_desk', permissions: receptionist.permissions };
    vi.mocked(rolesApi.create).mockResolvedValue(copied);
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('button', { name: 'New role' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Role name/), 'Front Desk');
    const source = within(dialog).getByLabelText('Copy permissions from');
    expect(source).toHaveValue('');
    await userEvent.selectOptions(source, 'r-reception');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(rolesApi.create).toHaveBeenCalledWith({ name: 'Front Desk', slug: 'front_desk', description: undefined, copy_from_role_id: 'r-reception' }));
    expect(await screen.findByText('3 of 5 permissions granted')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Patients — Create' })).toBeChecked();
  });

  it('offers deletion only for custom roles and confirms first', async () => {
    vi.mocked(rolesApi.remove).mockResolvedValue(custom);
    renderRoles();
    await screen.findByText(/always has every permission/);
    expect(screen.queryByRole('button', { name: 'Delete role' })).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: /^lab tech/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete role' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Delete the role "lab tech"/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(rolesApi.remove).toHaveBeenCalledWith('r-lab'));
    expect(await screen.findByText('Role deleted')).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderRoles();
    expect(await screen.findByRole('heading', { level: 1, name: /الأدوار والصلاحيات/ })).toBeInTheDocument();
    expect(screen.getByText('المرضى')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'إغلاق الكل' }));
    expect(screen.queryByRole('checkbox', { name: /المرضى/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'فتح الكل' }));
    expect(screen.getByText('المرضى')).toBeInTheDocument();
  });

  // ---- 013 B003-1 ---------------------------------------------------------------------------------
  it('keeps unsaved edits per role and saves every edited role', async () => {
    vi.mocked(rolesApi.setPermissions).mockImplementation(async (id, grants) => ({ ...(id === 'r-lab' ? custom : receptionist), permissions: grants }));
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('radio', { name: /^Receptionist/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Patients — Delete' }));
    await userEvent.click(screen.getByRole('radio', { name: /^lab tech/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Patients — Read' }));
    expect(screen.getByRole('radio', { name: 'Receptionist (unsaved)' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /^Receptionist/ }));
    expect(screen.getByRole('checkbox', { name: 'Patients — Delete' })).toBeChecked();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save all changes' }));
    await waitFor(() => expect(rolesApi.setPermissions).toHaveBeenCalledTimes(2));
    expect(vi.mocked(rolesApi.setPermissions).mock.calls.map((c) => c[0]).sort()).toEqual(['r-lab', 'r-reception']);
    await waitFor(() => expect(screen.queryByText('Unsaved changes')).toBeNull());
  });

  it('discards the current role edits on request', async () => {
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('radio', { name: /^Receptionist/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Patients — Delete' }));
    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.getByRole('checkbox', { name: 'Patients — Delete' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
  });

  it('asks before leaving the page with unsaved edits', async () => {
    renderPage(
      <ToastProvider>
        <AdminRoles />
        <Link to="/elsewhere">away</Link>
      </ToastProvider>,
      { route: '/admin/roles', path: '/admin/roles', extraRoutes: <Route path="/elsewhere" element={<p>elsewhere page</p>} /> }
    );
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('radio', { name: /^Receptionist/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Patients — Delete' }));
    await userEvent.click(screen.getByText('away'));
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await flushRouteCommit(() => screen.queryByText('elsewhere page') !== null);
    expect(await screen.findByText('elsewhere page')).toBeInTheDocument();
  });

  it('stops following the name once the slug is edited by hand (014 S003-3a)', async () => {
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.click(screen.getByRole('button', { name: 'New role' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Role name/), 'Lab Tech');
    const slug = within(dialog).getByLabelText(/^Slug/);
    expect(slug).toHaveValue('lab_tech');
    await userEvent.clear(slug);
    await userEvent.type(slug, 'lab');
    await userEvent.type(within(dialog).getByLabelText(/Role name/), ' Senior');
    expect(slug).toHaveValue('lab');
  });

  it('shows roles as one-click pills (014 S003-2)', async () => {
    renderRoles();
    await screen.findByText(/always has every permission/);
    const pills = screen.getByRole('radiogroup', { name: 'Role' });
    expect(within(pills).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Owner', 'Receptionist', 'lab tech']);
    await userEvent.click(within(pills).getByRole('radio', { name: 'Receptionist' }));
    expect(within(pills).getByRole('radio', { name: 'Receptionist' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('combobox', { name: 'Role' })).toBeNull();
  });
});
