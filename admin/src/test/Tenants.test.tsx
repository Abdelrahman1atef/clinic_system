import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { renderPage, owner } from './render';
import { switchLanguage, t } from './setup';
import Overview from '../pages/Overview';
import Tenants from '../pages/Tenants';
import * as tenantsApi from '../api/tenants';
import type { Overview as OverviewData, TenantRow } from '../api/tenants';
import { ApiError } from '../api/client';

vi.mock('../api/tenants');

const overview = vi.mocked(tenantsApi.overview);
const list = vi.mocked(tenantsApi.list);
const exportCsv = vi.mocked(tenantsApi.exportCsv);

const OVERVIEW: OverviewData = {
  by_status: { trialing: 1, active: 12, past_due: 2, suspended: 3, cancelled: 4, deleted: 0 },
  created_7d: 5,
  created_30d: 9,
  messages_today: { whatsapp: 120, sms: 30, email: 8 },
  queues: {
    audit: { waiting: 0, active: 1, delayed: 0, failed: 0 },
    messages: { waiting: 7, active: 2, delayed: 1, failed: 3 },
  },
  errors_last_hour: 4,
};

const row = (overrides: Partial<TenantRow>): TenantRow => ({
  id: 'org-1',
  name: 'Al Noor Dental',
  name_ar: 'عيادة النور',
  slug: 'al-noor',
  type: 'dental_clinic',
  country: 'SA',
  status: 'active',
  branches: 2,
  active_users: 7,
  patients: 1530,
  messages_month: 420,
  storage_bytes: 5_242_880,
  created_at: '2026-09-01T00:00:00Z',
  last_activity_at: '2026-10-11T08:00:00Z',
  ...overrides,
});

const PAGE = { items: [row({}), row({ id: 'org-2', name: 'Lotus Hospital', name_ar: null, slug: 'lotus', type: 'hospital', country: 'AE', status: 'suspended', last_activity_at: null })], total: 45, page: 1, page_size: 25 };

describe('<Overview>', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    overview.mockResolvedValue(OVERVIEW);
  });

  it('shows the clinics by status, new clinics, today\'s messages, errors and the queues', async () => {
    renderPage(<Overview />);
    expect(await screen.findByText(t('statuses.suspended'))).toBeInTheDocument();
    const tile = (label: string) => screen.getAllByText(label).map((el) => el.closest('div.rounded-md') as HTMLElement | null).find(Boolean) as HTMLElement;
    expect(within(tile(t('statuses.active'))).getByText('12')).toBeInTheDocument();
    expect(within(tile(t('overview.created_7d'))).getByText('5')).toBeInTheDocument();
    expect(within(tile(t('overview.created_30d'))).getByText('9')).toBeInTheDocument();
    expect(within(tile(t('usage.whatsapp'))).getByText('120')).toBeInTheDocument();
    expect(within(tile(t('overview.errors_last_hour'))).getByText('4')).toBeInTheDocument();
    const messagesRow = screen.getByText('messages').closest('tr') as HTMLElement;
    expect(within(messagesRow).getByText('7')).toBeInTheDocument();
    expect(within(messagesRow).getByText('3')).toBeInTheDocument();
  });

  it('links each status tile to the list filtered by that status', async () => {
    renderPage(<Overview />);
    const link = (await screen.findByText(t('statuses.suspended'))).closest('a');
    expect(link).toHaveAttribute('href', '/tenants?status=suspended');
  });

  it('shows the error when the overview cannot be read', async () => {
    overview.mockRejectedValue(new ApiError(403, 'Your role does not allow this action.'));
    renderPage(<Overview />);
    expect(await screen.findByText('Your role does not allow this action.')).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<Overview />);
    expect(await screen.findByRole('heading', { name: 'نظرة عامة' })).toBeInTheDocument();
  });
});

describe('<Tenants>', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    list.mockResolvedValue(PAGE);
  });

  const view = (route = '/tenants', admin = owner) =>
    renderPage(<Tenants />, { route, path: '/tenants', admin, extraRoutes: <Route path="/tenants/:id" element={<p>clinic page</p>} /> });

  it('lists the clinics with status, usage figures and the dates', async () => {
    view();
    expect(await screen.findByText('Al Noor Dental')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText(t('statuses.active'))).toBeInTheDocument();
    expect(within(rows[0]).getByText('1,530')).toBeInTheDocument();
    expect(within(rows[0]).getByText('5 MB')).toBeInTheDocument();
    expect(within(rows[1]).getByText(t('statuses.suspended'))).toBeInTheDocument();
    expect(within(rows[1]).getByText(t('types.hospital'))).toBeInTheDocument();
    expect(screen.getByText(t('tenants.total', { count: 45 }))).toBeInTheDocument();
  });

  it('reads the filters from the address', async () => {
    view('/tenants?status=suspended&country=AE&q=lotus&page=2');
    await screen.findByText('Al Noor Dental');
    expect(list).toHaveBeenLastCalledWith({ q: 'lotus', status: 'suspended', type: '', country: 'AE', page: 2 });
    expect(screen.getByLabelText(new RegExp(`^${t('tenants.search')}`))).toHaveValue('lotus');
    expect(screen.getByLabelText(t('tenants.status'))).toHaveValue('suspended');
  });

  it('applies new filters (back to the first page) and clears them', async () => {
    view();
    await screen.findByText('Al Noor Dental');
    await userEvent.type(screen.getByLabelText(new RegExp(`^${t('tenants.search')}`)), 'noor');
    await userEvent.selectOptions(screen.getByLabelText(t('tenants.status')), 'active');
    await userEvent.click(screen.getByRole('button', { name: t('tenants.apply') }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ q: 'noor', status: 'active', type: '', country: '', page: 1 }));
    await userEvent.click(screen.getByRole('button', { name: t('tenants.reset') }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ q: '', status: '', type: '', country: '', page: 1 }));
  });

  it('opens a clinic from its name', async () => {
    view();
    await userEvent.click(await screen.findByRole('link', { name: 'Al Noor Dental' }));
    expect(await screen.findByText('clinic page')).toBeInTheDocument();
  });

  it('pages through the results', async () => {
    view();
    await screen.findByText('Al Noor Dental');
    await userEvent.click(screen.getByRole('button', { name: t('common.next') }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  });

  it('exports CSV for roles that may, hides the button from viewers', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    exportCsv.mockResolvedValue(new Blob(['a']));
    const first = view();
    await screen.findByText('Al Noor Dental');
    await userEvent.click(screen.getByRole('button', { name: t('tenants.export') }));
    await waitFor(() => expect(exportCsv).toHaveBeenCalledTimes(1));
    first.unmount();
    view('/tenants', { ...owner, role: 'platform_viewer' });
    await screen.findByText('Al Noor Dental');
    expect(screen.queryByRole('button', { name: t('tenants.export') })).not.toBeInTheDocument();
  });

  it('shows the Arabic name in Arabic, the empty state and errors', async () => {
    await switchLanguage('ar');
    const first = view();
    expect(await screen.findByRole('link', { name: 'عيادة النور' })).toBeInTheDocument();
    first.unmount();
    list.mockResolvedValueOnce({ items: [], total: 0, page: 1, page_size: 25 });
    const second = view();
    expect(await screen.findByText(t('tenants.empty'))).toBeInTheDocument();
    second.unmount();
    list.mockRejectedValueOnce(new ApiError(500, 'Something went wrong.'));
    view();
    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument();
  });
});
