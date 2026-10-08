import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import Segments from '../../pages/Segments';
import RequirePermission from '../../components/RequirePermission';
import { visibleSections } from '../../layout/navigation';
import * as segmentsApi from '../../api/segments';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { adminUser, doctorUser, receptionistUser } from '../mocks/api';
import { OPTIONS, marketer, segment, segmentReader } from '../components/segments/fixtures';
import * as campaignsApi from '../../api/campaigns';
import * as templatesApi from '../../api/message-templates';
import { MARKETING_TEMPLATES, fakePlan } from '../components/campaigns/fixtures';

// 024 US4: the campaign dialog opened from a row.
vi.mock('../../api/campaigns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/campaigns')>();
  return { ...actual, preview: vi.fn(), create: vi.fn() };
});
vi.mock('../../api/message-templates');

vi.mock('../../api/segments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/segments')>();
  return { ...actual, list: vi.fn(), remove: vi.fn(), options: vi.fn(), exportCsv: vi.fn() };
});

const page = (items: segmentsApi.Segment[], total = items.length): segmentsApi.Page<segmentsApi.Segment> => ({ items, total, skip: 0, take: 25 });

const BRANCH_SEGMENT = segment({
  id: 'seg-2',
  name: 'North branch VIPs',
  description: null,
  filters: { logic: 'OR', conditions: [{ field: 'branch_id', operator: 'eq', value: OPTIONS.branches[0].id }, { field: 'tags', operator: 'contains', value: 'VIP' }] },
  patient_count: 1,
  counted_at: null,
});

const renderSegments = (user: typeof marketer = marketer) =>
  renderPage(
    <RequirePermission permission="segmentation:read">
      <Segments />
    </RequirePermission>,
    { route: '/marketing/segments', path: '/marketing/segments', user, extraRoutes: <Route path="/dashboard" element={<p>dashboard page</p>} /> }
  );

/** 024 T017 / T020 (contracts/ui.md *Segments*): the saved segments list. */
describe('<Segments>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(segmentsApi.list).mockReset().mockResolvedValue(page([segment(), BRANCH_SEGMENT]));
    vi.mocked(segmentsApi.remove).mockReset().mockResolvedValue({ id: 'seg-1', deleted_at: '2026-10-08T10:00:00.000Z' });
    vi.mocked(segmentsApi.options).mockReset().mockResolvedValue(OPTIONS);
    vi.mocked(templatesApi.list).mockReset().mockResolvedValue(MARKETING_TEMPLATES);
    vi.mocked(campaignsApi.preview).mockReset().mockImplementation(fakePlan());
  });

  it('lists each segment: name (link), conditions in words, last count and when, who created it', async () => {
    renderSegments();
    const row = within(await screen.findByTestId('segment-seg-1'));
    expect(row.getByRole('link', { name: 'Recall due — 6 months' })).toHaveAttribute('href', '/marketing/segments/seg-1');
    expect(row.getByText('Patients to call back')).toBeInTheDocument();
    expect(row.getByText('Last visit more than 180 days ago and Has an upcoming appointment: No')).toBeInTheDocument();
    expect(row.getByText(t('segments.patients_count', { count: 2 }))).toBeInTheDocument();
    expect(row.getByText(/^counted 5 minutes ago$/)).toBeInTheDocument();
    expect(row.getByText('Admin User')).toBeInTheDocument();
    expect(segmentsApi.list).toHaveBeenCalledWith({ q: undefined, skip: 0, take: 25 });
    // A branch condition is worded with the branch's name (fetched for it).
    const branchRow = within(screen.getByTestId('segment-seg-2'));
    await waitFor(() => expect(branchRow.getByText('Branch is Main or Tags includes VIP')).toBeInTheDocument());
    expect(branchRow.getByText(t('segments.list.never_counted'))).toBeInTheDocument();
  });

  it('searches by name a moment after typing', async () => {
    renderSegments();
    await screen.findByTestId('segment-seg-1');
    await userEvent.type(screen.getByRole('searchbox', { name: t('segments.list.search') }), 'recall');
    await waitFor(() => expect(segmentsApi.list).toHaveBeenLastCalledWith({ q: 'recall', skip: 0, take: 25 }));
  });

  it('offers New segment and Delete (confirmed) with Segmentation Write, and Export on each row', async () => {
    renderSegments();
    await screen.findByTestId('segment-seg-1');
    expect(screen.getByRole('link', { name: t('segments.new') })).toHaveAttribute('href', '/marketing/segments/new');
    expect(within(screen.getByTestId('segment-seg-1')).getByRole('button', { name: t('segments.export.button_named', { name: 'Recall due — 6 months' }) })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('segments.list.delete_named', { name: 'Recall due — 6 months' }) }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Campaigns already sent from it keep the conditions/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('common.delete') }));
    await waitFor(() => expect(segmentsApi.remove).toHaveBeenCalledWith('seg-1'));
    expect(await screen.findByText(t('segments.list.deleted'))).toBeInTheDocument();
    await waitFor(() => expect(segmentsApi.list).toHaveBeenCalledTimes(2));
  });

  it('opens the campaign dialog for a row with Segmentation Write + Messages Send (024 US4: Send campaign → Send to N)', async () => {
    renderSegments();
    await screen.findByTestId('segment-seg-1');
    await userEvent.click(within(screen.getByTestId('segment-seg-1')).getByRole('button', { name: t('campaigns.send_campaign_named', { name: 'Recall due — 6 months' }) }));
    expect(await screen.findByRole('dialog', { name: t('campaigns.dialog.title', { name: 'Recall due — 6 months' }) })).toBeInTheDocument();
    await waitFor(() => expect(campaignsApi.preview).toHaveBeenCalledWith('seg-1', expect.objectContaining({ channel: 'whatsapp' })));
  });

  it('shows no New segment or Delete without Segmentation Write (Export stays)', async () => {
    renderSegments(segmentReader);
    await screen.findByTestId('segment-seg-1');
    expect(screen.queryByRole('link', { name: t('segments.new') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('segments.list.delete_named', { name: 'Recall due — 6 months' }) })).toBeNull();
    expect(screen.queryByRole('button', { name: t('campaigns.send_campaign_named', { name: 'Recall due — 6 months' }) })).toBeNull();
    expect(within(screen.getByTestId('segment-seg-1')).getByRole('button', { name: t('segments.export.button_named', { name: 'Recall due — 6 months' }) })).toBeInTheDocument();
  });

  it('shows an empty state with New segment when nothing is saved yet', async () => {
    vi.mocked(segmentsApi.list).mockResolvedValue(page([]));
    renderSegments();
    expect(await screen.findByText(t('segments.list.empty_title'))).toBeInTheDocument();
    // In the header and in the empty state.
    expect(screen.getAllByRole('link', { name: t('segments.new') })).toHaveLength(2);
  });

  it('sends a user without Segmentation Read to the dashboard', async () => {
    renderSegments(receptionistUser as typeof marketer);
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(segmentsApi.list).not.toHaveBeenCalled();
  });

  it('is written in Arabic', async () => {
    await switchLanguage('ar');
    renderSegments();
    const row = within(await screen.findByTestId('segment-seg-1'));
    expect(screen.getByRole('heading', { name: t('segments.title') })).toHaveTextContent('الشرائح');
    expect(row.getByText(t('segments.patients_count', { count: 2 }))).toHaveTextContent('مريضان');
    expect(row.getByText('المدير')).toBeInTheDocument();
  });
});

/** 024 T017 / T035 (contracts/ui.md *Navigation*): the *Marketing* section holds *Segments* and *Campaigns* for Segmentation Read holders only. */
describe('navigation — Marketing', () => {
  const navOf = (user: { permissions: string[] }) =>
    visibleSections((pairs) => pairs.some((p) => user.permissions.includes(p))).map((s) => ({ section: s.labelKey, items: s.items.map((i) => i.to) }));

  it('shows Marketing → Segments and Campaigns to the owner and admin (Segmentation Read)', () => {
    expect(navOf(marketer)).toContainEqual({ section: 'nav.marketing', items: ['/marketing/segments', '/marketing/campaigns'] });
    expect(navOf(segmentReader)).toContainEqual({ section: 'nav.marketing', items: ['/marketing/segments', '/marketing/campaigns'] });
  });

  it('hides Marketing from the receptionist, the doctor and anyone without Segmentation Read', () => {
    for (const user of [receptionistUser, doctorUser, adminUser]) {
      expect(navOf(user).map((s) => s.section)).not.toContain('nav.marketing');
    }
  });
});
