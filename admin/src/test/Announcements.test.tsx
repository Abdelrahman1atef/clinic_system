import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import Announcements from '../pages/Announcements';
import * as announcementsApi from '../api/announcements';
import * as plansApi from '../api/plans';
import * as registryApi from '../api/registry';
import * as tenantsApi from '../api/tenants';
import type { Announcement } from '../api/announcements';

vi.mock('../api/announcements', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/announcements')>();
  return { ...original, list: vi.fn(), create: vi.fn(), update: vi.fn(), end: vi.fn() };
});
vi.mock('../api/plans');
vi.mock('../api/registry');
vi.mock('../api/tenants');

const support = { ...owner, id: 's-1', role: 'platform_support' as const };
const viewer = { ...owner, id: 'v-1', role: 'platform_viewer' as const };

const row = (id: string, over: Partial<Announcement> = {}): Announcement => ({
  id, title: `Title ${id}`, title_ar: `عنوان ${id}`, body: 'Body', body_ar: 'نص', severity: 'warning',
  audience: { all: true, plan_ids: [], specialty_ids: [], organization_ids: [] }, roles: 'everyone',
  starts_at: '2026-10-17T10:00:00.000Z', ends_at: '2026-10-18T10:00:00.000Z', dismissible: true, ended_at: null, state: 'live', created_at: '2026-10-16T10:00:00.000Z', ...over,
});

/** 028 T106 (FR-063, contracts/ui.md *Announcements*): the list with scheduled / live / ended, the editor with both languages and a preview, *End*. */
describe('<Announcements>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(announcementsApi.list).mockResolvedValue([
      row('live1'), row('soon', { state: 'scheduled', severity: 'info', audience: { all: false, plan_ids: ['p1'], specialty_ids: ['s1', 's2'], organization_ids: [] } }),
      row('old', { state: 'ended', severity: 'critical', roles: 'owners_admins' }),
    ]);
    vi.mocked(plansApi.list).mockResolvedValue([{ id: 'p1', name: 'Clinic', name_ar: 'العيادة' }] as never);
    vi.mocked(registryApi.specialties).mockResolvedValue([{ id: 's1', name: 'Dentistry', name_ar: 'الأسنان' }] as never);
    vi.mocked(tenantsApi.list).mockResolvedValue({ items: [{ id: 'o1', name: 'Smile Clinic', name_ar: null }], total: 1, page: 1, page_size: 25 } as never);
  });

  it('lists each announcement with its state, severity, audience and window; End and Edit only while not ended', async () => {
    renderPage(<Announcements />, { admin: support });
    const live = await screen.findByTestId('announcement-live1');
    expect(within(live).getByText('Live')).toBeInTheDocument();
    expect(within(live).getByText('Warning')).toBeInTheDocument();
    expect(within(live).getByText('All clinics')).toBeInTheDocument();
    expect(within(live).getByRole('button', { name: 'End' })).toBeInTheDocument();
    const soon = screen.getByTestId('announcement-soon');
    expect(within(soon).getByText('Scheduled')).toBeInTheDocument();
    expect(within(soon).getByText('1 plan · 2 specialties')).toBeInTheDocument();
    const old = screen.getByTestId('announcement-old');
    expect(within(old).getByText('Ended')).toBeInTheDocument();
    expect(within(old).getByText('Owners and Admins only')).toBeInTheDocument();
    expect(within(old).queryByRole('button', { name: 'End' })).toBeNull();
    expect(within(old).queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('hides New, Edit and End from a viewer', async () => {
    renderPage(<Announcements />, { admin: viewer });
    await screen.findByTestId('announcement-live1');
    expect(screen.queryByRole('button', { name: 'New announcement' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'End' })).toBeNull();
  });

  it('ends an announcement in two clicks and reloads', async () => {
    vi.mocked(announcementsApi.end).mockResolvedValue(row('live1', { state: 'ended' }));
    const user = userEvent.setup();
    renderPage(<Announcements />, { admin: support });
    const live = await screen.findByTestId('announcement-live1');
    await user.click(within(live).getByRole('button', { name: 'End' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/End "Title live1" now\?/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'End' }));
    await waitFor(() => expect(announcementsApi.end).toHaveBeenCalledWith('live1'));
    await waitFor(() => expect(announcementsApi.list).toHaveBeenCalledTimes(2));
  });

  it('creates one in both languages with a live preview and a chosen audience', async () => {
    vi.mocked(announcementsApi.create).mockResolvedValue(row('new1'));
    const user = userEvent.setup();
    renderPage(<Announcements />, { admin: support });
    await screen.findByTestId('announcement-live1');
    await user.click(screen.getByRole('button', { name: 'New announcement' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Title (English)'), 'Maintenance');
    await user.type(dialog.getByLabelText('Title (Arabic)'), 'صيانة');
    await user.type(dialog.getByLabelText('Text (English)'), 'Tonight');
    await user.type(dialog.getByLabelText('Text (Arabic)'), 'الليلة');
    expect(within(dialog.getByTestId('announcement-preview')).getByText('Maintenance')).toBeInTheDocument();
    await user.selectOptions(dialog.getByLabelText('Severity'), 'critical');
    await user.click(dialog.getByLabelText('All clinics'));
    await user.click(await dialog.findByRole('checkbox', { name: 'Clinic' }));
    await user.type(dialog.getByLabelText('Chosen clinics'), 'Smi');
    await user.click(await dialog.findByRole('button', { name: 'Smile Clinic' }));
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(announcementsApi.create).toHaveBeenCalled());
    expect(announcementsApi.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Maintenance', title_ar: 'صيانة', body: 'Tonight', body_ar: 'الليلة', severity: 'critical', roles: 'everyone', dismissible: true,
        audience: { all: false, plan_ids: ['p1'], specialty_ids: [], organization_ids: ['o1'] },
      })
    );
  });

  it('shows the server message when the window is refused', async () => {
    const { ApiError } = await import('../api/client');
    vi.mocked(announcementsApi.create).mockRejectedValue(new ApiError(422, 'The announcement must end in the future, after it starts.'));
    const user = userEvent.setup();
    renderPage(<Announcements />, { admin: support });
    await screen.findByTestId('announcement-live1');
    await user.click(screen.getByRole('button', { name: 'New announcement' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('The announcement must end in the future, after it starts.')).toBeInTheDocument();
  });

  it('edits an existing announcement', async () => {
    vi.mocked(announcementsApi.update).mockResolvedValue(row('live1'));
    const user = userEvent.setup();
    renderPage(<Announcements />, { admin: support });
    const live = await screen.findByTestId('announcement-live1');
    await user.click(within(live).getByRole('button', { name: 'Edit' }));
    const dialog = within(await screen.findByRole('dialog'));
    const title = dialog.getByLabelText('Title (English)');
    await user.clear(title);
    await user.type(title, 'Changed');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(announcementsApi.update).toHaveBeenCalledWith('live1', expect.objectContaining({ title: 'Changed' })));
  });

  it('shows Arabic titles and labels in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<Announcements />, { admin: support });
    expect(await screen.findByText('عنوان live1')).toBeInTheDocument();
    expect(screen.getAllByText('مباشر').length).toBeGreaterThan(0);
  });
});
