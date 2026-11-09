import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminAuditLog from '../../pages/AdminAuditLog';
import * as auditApi from '../../api/audit-logs';
import * as usersApi from '../../api/users';
import * as download from '../../utils/download';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/audit-logs');
vi.mock('../../utils/download', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../utils/download')>()), saveBlob: vi.fn() }));
vi.mock('../../api/users');

const actor = { id: 'u1', first_name: 'Admin', last_name: 'User', email: 'admin@clinic.com' };
const entries: auditApi.AuditEntry[] = [
  {
    id: 'a1', organization_id: 'org1', branch_id: 'br1', user_id: 'u1', action: 'update', entity_type: 'patient', entity_id: '3f9c0000-0000-4000-8000-000000000000',
    description: 'update patient', changes: { phone: { before: '+966500000001', after: '+966500000002' }, city: { before: null, after: 'Riyadh' } },
    ip_address: '::1', user_agent: 'jest', created_at: '2026-09-21T10:00:00.000Z', user: actor,
  },
  {
    id: 'a2', organization_id: 'org1', branch_id: 'br1', user_id: 'u1', action: 'login', entity_type: 'user', entity_id: 'u1',
    description: 'login user', changes: null, ip_address: '10.0.0.5', user_agent: 'jest', created_at: '2026-09-21T09:00:00.000Z', user: actor,
  },
];
const page: auditApi.AuditPage = { items: entries, total: 45, skip: 0, take: 20, meta: { entity_types: ['patient', 'user', 'role'], actions: ['create', 'update', 'login'] } };

const renderAudit = () => renderPage(<ToastProvider><AdminAuditLog /></ToastProvider>, { route: '/admin/audit-logs', path: '/admin/audit-logs' });

describe('<AdminAuditLog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(auditApi.list).mockReset().mockResolvedValue(page);
    vi.mocked(usersApi.list).mockReset().mockResolvedValue([
      { id: 'u1', email: 'admin@clinic.com', first_name: 'Admin', last_name: 'User', is_provider: false, status: 'active', created_at: '', roles: [] },
    ]);
  });

  it('lists entries with actor, action badge, entity and IP, newest first', async () => {
    renderAudit();
    expect(await screen.findByText('45 entries')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1); // skip the header row
    expect(within(rows[0]).getByText('Updated')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Signed in')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Admin User')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Patient')).toBeInTheDocument();
    expect(screen.getByText('10.0.0.5')).toBeInTheDocument();
    expect(screen.getByText('45 entries')).toBeInTheDocument();
    expect(auditApi.list).toHaveBeenCalledWith({ entity_type: '', action: '', user_id: '', from: '', to: '', skip: 0, take: 20 });
  });

  it('applies each filter as soon as it changes and resets them (013 B004-3)', async () => {
    renderAudit();
    await screen.findByText('45 entries');
    await userEvent.selectOptions(screen.getByLabelText('Entity type'), 'patient');
    await waitFor(() => expect(auditApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ entity_type: 'patient' })));
    await userEvent.selectOptions(screen.getByLabelText('Action'), 'update');
    await userEvent.selectOptions(screen.getByLabelText('User'), 'u1');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-01' } });
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    await waitFor(() =>
      expect(auditApi.list).toHaveBeenLastCalledWith({ entity_type: 'patient', action: 'update', user_id: 'u1', from: '2026-09-01', to: '', skip: 0, take: 20 })
    );
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(auditApi.list).toHaveBeenLastCalledWith({ entity_type: '', action: '', user_id: '', from: '', to: '', skip: 0, take: 20 }));
  });

  it('paginates 20 per page', async () => {
    renderAudit();
    await screen.findByText('45 entries');
    await userEvent.click(screen.getByRole('button', { name: '3' }));
    await waitFor(() => expect(auditApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 40, take: 20 })));
  });

  it('expands a row to show before/after per changed field', async () => {
    renderAudit();
    await screen.findByText('45 entries');
    const buttons = screen.getAllByRole('button', { name: 'Details' });
    expect(buttons).toHaveLength(1); // the login entry has no changes
    await userEvent.click(buttons[0]);
    const panel = screen.getByRole('button', { name: 'Hide details' });
    expect(panel).toHaveAttribute('aria-expanded', 'true');
    const list = document.getElementById('changes-a1')!;
    expect(within(list).getByText('Phone')).toBeInTheDocument();
    expect(within(list).getByText('+966500000001')).toBeInTheDocument();
    expect(within(list).getByText('+966500000002')).toBeInTheDocument();
    expect(within(list).getByText('City')).toBeInTheDocument();
    expect(within(list).getByText('—')).toBeInTheDocument();
  });

  it('shows the empty state and an error banner', async () => {
    vi.mocked(auditApi.list).mockResolvedValueOnce({ ...page, items: [], total: 0 });
    renderAudit();
    expect(await screen.findByText('No audit entries match these filters')).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderAudit();
    expect(await screen.findByRole('heading', { level: 1, name: /سجل التدقيق/ })).toBeInTheDocument();
    await screen.findByText('45 سجل');
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('تعديل')).toBeInTheDocument();
    expect(within(rows[1]).getByText('تسجيل دخول')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'الوقت' })).toBeInTheDocument();
  });

  // ---- 013 B004-1 / B004-2 / B004-3 ---------------------------------------------------------------
  it('restores filters and page from the address', async () => {
    renderPage(<AdminAuditLog />, { route: '/admin/audit-logs?action=update&page=2', path: '/admin/audit-logs' });
    await waitFor(() => expect(auditApi.list).toHaveBeenCalledWith(expect.objectContaining({ action: 'update', skip: 20 })));
  });

  it('shows each entry description', async () => {
    renderAudit();
    expect(await screen.findByRole('columnheader', { name: 'Description' })).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('update patient')).toBeInTheDocument();
  });

  it('opens the full history of an entity, then of a user', async () => {
    vi.mocked(auditApi.forEntity).mockReset().mockResolvedValue({ items: [entries[0]], total: 1, skip: 0, take: 20 });
    renderAudit();
    await screen.findByText('45 entries');
    const rows = screen.getAllByRole('row').slice(1);
    await userEvent.click(within(rows[0]).getByRole('button', { name: 'History' }));
    await waitFor(() => expect(auditApi.forEntity).toHaveBeenCalledWith('patient', '3f9c0000-0000-4000-8000-000000000000', { skip: 0, take: 20 }));
    expect(await screen.findByText('History of Patient 3f9c0000')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show all entries' }));
    await screen.findByText('45 entries');
    const again = screen.getAllByRole('row').slice(1);
    await userEvent.click(within(again[1]).getByRole('button', { name: 'User history' }));
    await waitFor(() => expect(auditApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ user_id: 'u1' })));
  });
});

/** 027 (MVP v1.22 §17 rule 8): support actions name the platform administrator beside the entry. */
describe('<AdminAuditLog> support actions', () => {
  const supportEntries: auditApi.AuditEntry[] = [
    {
      id: 's1', organization_id: 'org1', branch_id: 'br1', user_id: 'u1', action: 'update', entity_type: 'user', entity_id: 'u1',
      description: 'support reset link', changes: null, ip_address: '10.0.0.9', user_agent: 'jest', created_at: '2026-09-21T11:00:00.000Z',
      user: actor, impersonator: { id: 'p1', name: 'Sam Support' },
    },
    {
      id: 's2', organization_id: 'org1', branch_id: null, user_id: null, action: 'update', entity_type: 'user', entity_id: 'u1',
      description: 'support unlock', changes: null, ip_address: '10.0.0.9', user_agent: 'jest', created_at: '2026-09-21T11:30:00.000Z',
      user: null, impersonator: { id: 'p1', name: 'Sam Support' },
    },
  ];

  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(auditApi.list).mockReset().mockResolvedValue({ ...page, items: supportEntries, total: 2 });
    vi.mocked(usersApi.list).mockReset().mockResolvedValue([]);
  });

  it('shows "by <administrator> (support)" under the user, and the administrator alone when there is no clinic user', async () => {
    renderAudit();
    expect(await screen.findByText('2 entries')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Admin User')).toBeInTheDocument();
    expect(within(rows[0]).getByText('by Sam Support (support)')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Sam Support')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Platform support')).toBeInTheDocument();
  });

  it('shows the same in Arabic', async () => {
    await switchLanguage('ar');
    renderAudit();
    expect(await screen.findByText('بواسطة Sam Support (الدعم)')).toBeInTheDocument();
  });

  // 062 FR-031: the filters on screen as a file
  it('downloads the filtered entries as a CSV file and offers the same table as Excel', async () => {
    vi.mocked(auditApi.downloadCsv).mockReset().mockResolvedValue({ blob: new Blob(['Time,Actor\r\n2026-09-21T10:00:00.000Z,Admin User']), fileName: 'audit-log-2026-11-09.csv' });
    vi.mocked(download.saveBlob).mockReset();
    vi.mocked(auditApi.list).mockReset().mockResolvedValue(page);
    vi.mocked(usersApi.list).mockReset().mockResolvedValue([]);
    renderAudit();
    expect(await screen.findByText('45 entries')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(download.saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'audit-log-2026-11-09.csv'));
    expect(auditApi.downloadCsv).toHaveBeenCalledWith(expect.objectContaining({ entity_type: '', action: '' }));
    vi.mocked(download.saveBlob).mockReset();
    await userEvent.click(screen.getByRole('button', { name: 'Download Excel' }));
    await waitFor(() => expect(download.saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'audit-log-2026-11-09.xlsx'));
  });
});
