import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminRoles from '../../pages/AdminRoles';
import * as rolesApi from '../../api/roles';
import * as permissionsApi from '../../api/permissions';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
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

  it('renders the receptionist matrix from the API, with the qualifier selector on qualified cells', async () => {
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'r-reception');
    expect(screen.getByRole('checkbox', { name: 'Patients — Create' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Patients — Delete' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Appointments — Read' })).toBeChecked();
    expect(screen.getByLabelText('Appointments — Read: Scope')).toHaveValue('own');
    // cells the catalogue does not define show n/a
    expect(screen.getAllByText('n/a').length).toBeGreaterThan(0);
    expect(screen.getByText('2 users')).toBeInTheDocument();
  });

  it('saves an edited matrix as the full grant list', async () => {
    vi.mocked(rolesApi.setPermissions).mockResolvedValue({ ...receptionist, permissions: receptionist.permissions.filter((p) => p.action !== 'create') });
    renderRoles();
    await screen.findByText(/always has every permission/);
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'r-reception');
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
    await userEvent.type(within(dialog).getByLabelText(/^Slug/), 'hygienist');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(rolesApi.create).toHaveBeenCalledWith({ name: 'Hygienist', slug: 'hygienist', description: undefined }));
    expect(await screen.findByText('Role created')).toBeInTheDocument();
    expect(screen.getByLabelText('Role')).toHaveValue('r-new');
    expect(screen.getByText('0 of 5 permissions granted')).toBeInTheDocument();
  });

  it('offers deletion only for custom roles and confirms first', async () => {
    vi.mocked(rolesApi.remove).mockResolvedValue(custom);
    renderRoles();
    await screen.findByText(/always has every permission/);
    expect(screen.queryByRole('button', { name: 'Delete role' })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'r-lab');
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
  });
});
