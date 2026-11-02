import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ClinicData from '../../pages/ClinicData';
import * as lifecycleApi from '../../api/lifecycle';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser } from '../mocks/api';
import { visibleSections } from '../../layout/navigation';

vi.mock('../../api/lifecycle', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/lifecycle')>();
  return { ...original, listExports: vi.fn(), requestExport: vi.fn(), downloadLink: vi.fn(), getDeletion: vi.fn(), confirmDeletion: vi.fn(), withdrawDeletion: vi.fn() };
});

const row = (over: Partial<lifecycleApi.TenantExport> = {}): lifecycleApi.TenantExport => ({
  id: 'e1', status: 'ready', progress: 100, size_bytes: 5_242_880, counts: {}, requested_by: 'owner',
  created_at: '2026-10-20T09:00:00.000Z', ready_at: '2026-10-20T09:05:00.000Z', expires_at: '2026-10-21T09:05:00.000Z',
  removed_at: null, download_count: 0, last_downloaded_at: null, error: null, ...over,
});

const owner = { ...adminUser, permissions: [...adminUser.permissions, 'tenant_data:export', 'tenant_data:delete_confirm'] };
const render = () => renderPage(<ClinicData />, { route: '/admin/clinic-data', path: '/admin/clinic-data', user: owner });

/** 034 (T010; MVP v1.30 §25 L1–L8): the Owner's *Clinic data* — export, download, and the deletion confirmation. */
describe('<ClinicData>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    for (const fn of Object.values(lifecycleApi)) if (vi.isMockFunction(fn)) fn.mockReset();
    vi.mocked(lifecycleApi.listExports).mockResolvedValue([row()]);
    vi.mocked(lifecycleApi.getDeletion).mockResolvedValue({ deletion: null, slug: 'smile', export_downloaded: false });
  });

  it('is in the Administration menu for Owners only', () => {
    const items = (user: typeof owner) =>
      visibleSections((pairs) => pairs.some((pair) => user.permissions.includes(pair))).flatMap((s) => s.items.map((i) => i.to));
    expect(items(owner)).toContain('/admin/clinic-data');
    expect(items({ ...owner, permissions: owner.permissions.filter((p) => !p.startsWith('tenant_data')) })).not.toContain('/admin/clinic-data');
  });

  it('lists exports and asks for a new one', async () => {
    vi.mocked(lifecycleApi.requestExport).mockResolvedValue(row({ id: 'e2', status: 'queued', progress: 0 }));
    render();
    expect(await screen.findByText('Ready')).toBeInTheDocument();
    expect(screen.getByText(/5 MB/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Export everything' }));
    await waitFor(() => expect(lifecycleApi.requestExport).toHaveBeenCalled());
  });

  it('downloads through a single-use link', async () => {
    vi.mocked(lifecycleApi.downloadLink).mockResolvedValue({ url: '/api/v1/tenant-exports/download?token=abc', expires_in: 300 });
    const assign = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, assign, origin: 'http://localhost' }, writable: true });
    render();
    await userEvent.click(await screen.findByRole('button', { name: 'Download' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(expect.stringContaining('/api/v1/tenant-exports/download?token=abc')));
  });

  it('learns of the download shortly after it starts (the deletion card then knows a copy was taken)', async () => {
    const scheduled = { id: 'd1', status: 'scheduled' as const, scheduled_for: '2027-01-20', retention_ends_at: '2027-01-18T00:00:00.000Z', owner_confirmed_at: null, owner_copy: null };
    vi.mocked(lifecycleApi.getDeletion)
      .mockResolvedValueOnce({ deletion: scheduled, slug: 'smile', export_downloaded: false })
      .mockResolvedValueOnce({ deletion: scheduled, slug: 'smile', export_downloaded: false })
      .mockResolvedValue({ deletion: scheduled, slug: 'smile', export_downloaded: true });
    vi.mocked(lifecycleApi.downloadLink).mockResolvedValue({ url: '/api/v1/tenant-exports/download?token=abc', expires_in: 300 });
    Object.defineProperty(window, 'location', { value: { ...window.location, assign: vi.fn(), origin: 'http://localhost' }, writable: true });
    render();
    expect(await screen.findByLabelText('The clinic keeps its records elsewhere')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(await screen.findByText(/You have downloaded/, {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it('confirms a scheduled deletion only with the address name and a copy', async () => {
    vi.mocked(lifecycleApi.getDeletion).mockResolvedValue({
      deletion: { id: 'd1', status: 'scheduled', scheduled_for: '2027-01-20', retention_ends_at: '2027-01-18T00:00:00.000Z', owner_confirmed_at: null, owner_copy: null },
      slug: 'smile',
      export_downloaded: false,
    });
    vi.mocked(lifecycleApi.confirmDeletion).mockResolvedValue({ deletion: null, slug: 'smile', export_downloaded: false });
    render();
    const confirm = await screen.findByRole('button', { name: 'Confirm deletion' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/address name/), 'smile');
    expect(confirm).toBeDisabled();
    await userEvent.click(screen.getByLabelText('The clinic keeps its records elsewhere'));
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(lifecycleApi.confirmDeletion).toHaveBeenCalledWith({ slug: 'smile', copy: 'kept_elsewhere' }));
  });

  it('offers to withdraw a confirmed deletion', async () => {
    vi.mocked(lifecycleApi.getDeletion).mockResolvedValue({
      deletion: { id: 'd1', status: 'confirmed', scheduled_for: '2027-01-20', retention_ends_at: '2027-01-18T00:00:00.000Z', owner_confirmed_at: '2026-12-01T10:00:00.000Z', owner_copy: 'export_downloaded' },
      slug: 'smile',
      export_downloaded: true,
    });
    vi.mocked(lifecycleApi.withdrawDeletion).mockResolvedValue({ deletion: null, slug: 'smile', export_downloaded: true });
    render();
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw confirmation' }));
    await waitFor(() => expect(lifecycleApi.withdrawDeletion).toHaveBeenCalled());
  });

  it('speaks Arabic', async () => {
    await switchLanguage('ar');
    render();
    expect(await screen.findByRole('heading', { name: 'بيانات العيادة' })).toBeInTheDocument();
  });
});
