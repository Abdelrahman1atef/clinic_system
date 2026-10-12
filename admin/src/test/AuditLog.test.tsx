import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage, t } from './setup';
import AuditLog from '../pages/AuditLog';
import * as auditApi from '../api/audit';
import type { AuditEntry } from '../api/audit';
import { ApiError } from '../api/client';

vi.mock('../api/audit');

const list = vi.mocked(auditApi.list);
const exportCsv = vi.mocked(auditApi.exportCsv);

const entry = (overrides: Partial<AuditEntry>): AuditEntry => ({
  id: 'e',
  created_at: '2026-10-12T08:30:00Z',
  admin: { id: 'a-1', name: 'Olivia Owner' },
  role: 'platform_owner',
  action: 'tenant.suspend',
  target_type: 'organization',
  target_id: 'org-1',
  organization: { id: 'org-1', name: 'Al Noor Clinic', slug: 'al-noor' },
  reason: 'Unpaid invoices',
  outcome: 'success',
  changes: null,
  ip_address: '203.0.113.9',
  ...overrides,
});

const PAGE: auditApi.AuditPage = {
  items: [
    entry({ id: 'e1' }),
    entry({ id: 'e2', action: 'admin.list', organization: null, reason: null, outcome: 'refused', admin: null, role: null }),
  ],
  total: 45,
  page: 1,
  page_size: 20,
};

describe('<AuditLog>', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    list.mockResolvedValue(PAGE);
  });

  it('lists entries with operator, action, outcome, clinic, reason and address', async () => {
    renderPage(<AuditLog />);
    expect(await screen.findByText('Al Noor Clinic')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Olivia Owner')).toBeInTheDocument();
    expect(within(rows[0]).getByText('tenant.suspend')).toBeInTheDocument();
    expect(within(rows[0]).getByText(t('audit.outcomes.success'))).toBeInTheDocument();
    expect(within(rows[0]).getByText('Unpaid invoices')).toBeInTheDocument();
    expect(within(rows[0]).getByText('203.0.113.9')).toBeInTheDocument();
    expect(within(rows[1]).getByText(t('audit.nobody'))).toBeInTheDocument();
    expect(within(rows[1]).getByText(t('audit.outcomes.refused'))).toBeInTheDocument();
    expect(screen.getByText(t('audit.total', { count: 45 }))).toBeInTheDocument();
  });

  it('applies the filters and starts again from the first page', async () => {
    renderPage(<AuditLog />);
    await screen.findByText('Al Noor Clinic');
    await userEvent.type(screen.getByLabelText(new RegExp(`^${t('audit.action')}`)), 'tenant.');
    await userEvent.selectOptions(screen.getByLabelText(t('audit.outcome')), 'refused');
    await userEvent.click(screen.getByRole('button', { name: t('audit.apply') }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ action: 'tenant.', outcome: 'refused', from: '', to: '', page: 1 }));
    await userEvent.click(screen.getByRole('button', { name: t('audit.reset') }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ page: 1 }));
  });

  it('pages through the results', async () => {
    renderPage(<AuditLog />);
    await screen.findByText('Al Noor Clinic');
    await userEvent.click(screen.getByRole('button', { name: t('common.next') }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ page: 2 }));
  });

  it('shows Export to owners only and downloads through the API', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    exportCsv.mockResolvedValue(new Blob(['a,b']));
    renderPage(<AuditLog />);
    await screen.findByText('Al Noor Clinic');
    await userEvent.click(screen.getByRole('button', { name: t('audit.export') }));
    await waitFor(() => expect(exportCsv).toHaveBeenCalledTimes(1));
  });

  it('hides Export from support', async () => {
    renderPage(<AuditLog />, { admin: { ...owner, role: 'platform_support' } });
    await screen.findByText('Al Noor Clinic');
    expect(screen.queryByRole('button', { name: t('audit.export') })).not.toBeInTheDocument();
  });

  it('shows the empty state and an error', async () => {
    list.mockResolvedValueOnce({ items: [], total: 0, page: 1, page_size: 20 });
    const first = renderPage(<AuditLog />);
    expect(await screen.findByText(t('audit.empty'))).toBeInTheDocument();
    first.unmount();
    list.mockRejectedValueOnce(new ApiError(403, 'Your role does not allow this action.'));
    renderPage(<AuditLog />);
    expect(await screen.findByText('Your role does not allow this action.')).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<AuditLog />);
    expect(await screen.findByRole('heading', { name: 'سجل التدقيق' })).toBeInTheDocument();
  });
});
