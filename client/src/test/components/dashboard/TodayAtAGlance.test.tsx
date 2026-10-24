import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { TodayAtAGlance } from '../../../components/dashboard/TodayAtAGlance';
import * as reportsApi from '../../../api/reports';
import { renderPage } from '../../render';
import { switchLanguage, t } from '../../setup';
import { dashboardAnswer } from '../reports/fixtures';
import { doctorWithReports, ownerWithReports } from '../reports/users';

vi.mock('../../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/reports')>();
  return { ...actual, dashboard: vi.fn() };
});

const DAY = '2026-10-08';

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
};

/** The card with a stand-in for the waiting list: each click is one more load of the list. */
const Harness = ({ initial }: { initial: string | null }) => {
  const [key, setKey] = useState<string | null>(initial);
  return (
    <>
      <TodayAtAGlance date={DAY} reloadKey={key} />
      <button type="button" onClick={() => setKey((k) => `${k ?? 'load'}+`)}>
        list reloaded
      </button>
    </>
  );
};

const render = (user = ownerWithReports, initial: string | null = 'load-1') =>
  renderPage(<Harness initial={initial} />, { route: '/dashboard', path: '/dashboard', user, extraRoutes: <Route path="*" element={<Where />} /> });

const card = () => screen.findByRole('region', { name: t('dashboard.glance.title') });
const tile = (key: string) => screen.getByTestId(`glance-${key}`);
const expand = async () => userEvent.click(await screen.findByRole('button', { name: t('dashboard.glance.show_details') }));

/**
 * 025 US1 (FR-001–FR-003, FR-006, FR-007; contracts/ui.md *TodayAtAGlance*): every figure of the day in one card, each a
 * link to what is behind it; *As of* + *Refresh*; reloaded with the waiting list; the last figures kept with a notice when
 * a reload fails; the doctor's own day without the insurers' figures.
 */
describe('<TodayAtAGlance>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportsApi.dashboard).mockReset().mockResolvedValue(dashboardAnswer());
  });

  it('shows the §15 figures and 021\'s in one card, with when they were worked out', async () => {
    render();
    await expand();
    const glance = await card();
    await waitFor(() => expect(tile('appointments')).toHaveTextContent('11'));
    expect(reportsApi.dashboard).toHaveBeenCalledWith({ date: DAY, fresh: false });
    expect(tile('appointments')).toHaveTextContent('1 rescheduled');
    expect(tile('next_hour')).toHaveTextContent('2');
    expect(tile('waiting')).toHaveTextContent('2');
    expect(tile('in_chair')).toHaveTextContent('1');
    expect(tile('completed')).toHaveTextContent('3');
    expect(tile('cancelled')).toHaveTextContent('1');
    expect(tile('no_show')).toHaveTextContent('1');
    expect(tile('visit_types')).toHaveTextContent(/4\s*new/);
    expect(tile('visit_types')).toHaveTextContent(/6\s*follow-up/);
    expect(tile('new_patients')).toHaveTextContent('2');
    expect(tile('revenue_today')).toHaveTextContent(/1,700\.00/);
    expect(tile('revenue_today')).toHaveTextContent(/of which SAR\s?1,000\.00 from insurance companies/);
    expect(tile('outstanding')).toHaveTextContent(/650\.00/);
    expect(tile('outstanding')).toHaveTextContent(/200\.00 overdue/);
    expect(tile('insurers_owe')).toHaveTextContent(/3,400\.00/);
    expect(within(glance).getByTestId('generated-at')).toHaveTextContent(/^As of \d{2}:\d{2}$/);
  });

  it('opens what is behind each figure in one click (FR-006)', async () => {
    render();
    await expand();
    await waitFor(() => expect(tile('appointments')).toHaveTextContent('11'));
    const href = (key: string) => within(tile(key)).getByRole('link').getAttribute('href');
    for (const key of ['appointments', 'next_hour', 'waiting', 'in_chair', 'completed', 'visit_types']) expect(href(key)).toBe('/today');
    expect(href('cancelled')).toBe('/reports?tab=appointments&period=today');
    expect(href('no_show')).toBe('/reports?tab=appointments&period=today#no-shows');
    expect(href('new_patients')).toBe('/reports?tab=patients&period=today');
    expect(href('revenue_today')).toBe('/reports?tab=revenue&period=today');
    expect(href('outstanding')).toBe('/reports?tab=outstanding');
    expect(href('insurers_owe')).toBe('/billing/receivables');
    await userEvent.click(within(tile('revenue_today')).getByRole('link'));
    expect(await screen.findByTestId('where')).toHaveTextContent('/reports?tab=revenue&period=today');
  });

  it('gives the doctor their own day: My day at a glance, no insurers, outstanding → My income', async () => {
    vi.mocked(reportsApi.dashboard).mockResolvedValue(
      dashboardAnswer({
        scope: 'summary',
        money: { ...dashboardAnswer().money, revenue_today: { total: '300.00', patients: '300.00', insurers: null }, insurers_owe: null },
      })
    );
    render(doctorWithReports);
    await expand();
    expect(await screen.findByRole('region', { name: t('dashboard.glance.title_own') })).toBeInTheDocument();
    await waitFor(() => expect(tile('revenue_today')).toHaveTextContent(/300\.00/));
    expect(tile('revenue_today')).not.toHaveTextContent(/insurance/);
    expect(screen.queryByTestId('glance-insurers_owe')).toBeNull();
    expect(within(tile('outstanding')).getByRole('link')).toHaveAttribute('href', '/billing/income');
  });

  it('recomputes on Refresh (fresh) and reloads with the waiting list', async () => {
    render();
    await expand();
    await waitFor(() => expect(tile('waiting')).toHaveTextContent('2'));
    vi.mocked(reportsApi.dashboard).mockResolvedValue(dashboardAnswer({ appointments: { ...dashboardAnswer().appointments!, waiting: 3 } }));
    await userEvent.click(screen.getByRole('button', { name: t('reports.refresh') }));
    await waitFor(() => expect(reportsApi.dashboard).toHaveBeenLastCalledWith({ date: DAY, fresh: true }));
    await waitFor(() => expect(tile('waiting')).toHaveTextContent('3'));

    vi.mocked(reportsApi.dashboard).mockResolvedValue(dashboardAnswer({ appointments: { ...dashboardAnswer().appointments!, waiting: 4 } }));
    await userEvent.click(screen.getByRole('button', { name: 'list reloaded' }));
    await waitFor(() => expect(reportsApi.dashboard).toHaveBeenLastCalledWith({ date: DAY, fresh: false }));
    await waitFor(() => expect(tile('waiting')).toHaveTextContent('4'));
  });

  it('keeps the last figures with a notice when a reload fails (FR-007)', async () => {
    render();
    await expand();
    await waitFor(() => expect(tile('waiting')).toHaveTextContent('2'));
    vi.mocked(reportsApi.dashboard).mockRejectedValue(new Error('offline'));
    await userEvent.click(screen.getByRole('button', { name: 'list reloaded' }));
    expect(await screen.findByText(/The figures could not be refreshed/)).toBeInTheDocument();
    expect(tile('waiting')).toHaveTextContent('2');
  });

  it('says when the first load fails, and asks nothing before the waiting list has loaded', async () => {
    vi.mocked(reportsApi.dashboard).mockRejectedValue(new Error('offline'));
    render(ownerWithReports, null);
    await card();
    expect(reportsApi.dashboard).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'list reloaded' }));
    expect(await screen.findByText(t('dashboard.glance.load_failed'))).toBeInTheDocument();
  });

  // Live walk 2026-10-21 (owner's request): the card was a tall column of twelve look-alike tiles with no grouping, and a
  // quiet day was twelve tiny zeros (the Arabic ٠ is a dot) — nothing said how far the day had got or what to do next.
  it('groups the figures under visible headings and says how far the day has got', async () => {
    render();
    await expand();
    await waitFor(() => expect(tile('appointments')).toHaveTextContent('11'));
    expect(screen.getByRole('heading', { name: t('dashboard.glance.appointments_section') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: t('dashboard.glance.money_section') })).toBeInTheDocument();
    // 11 − 1 cancelled − 2 waiting − 1 in chair − 3 completed − 1 no-show = 3 not arrived yet.
    expect(tile('appointments')).toHaveTextContent('3 still to come');
    expect(screen.getByTestId('glance-progress')).toBeInTheDocument();
  });

  it('marks a zero figure as quiet, so the ones that matter stand out', async () => {
    vi.mocked(reportsApi.dashboard).mockResolvedValue(dashboardAnswer({ appointments: { ...dashboardAnswer().appointments!, waiting: 0 } }));
    render();
    await expand();
    await waitFor(() => expect(tile('appointments')).toHaveTextContent('11'));
    expect(tile('waiting')).toHaveAttribute('data-zero', 'true');
    expect(tile('in_chair')).not.toHaveAttribute('data-zero');
  });

  it('turns an empty day into one line and a way to book, not a bar of zeros', async () => {
    const empty = { total: 0, upcoming_next_hour: 0, waiting: 0, in_chair: 0, completed: 0, cancelled: 0, no_show: 0, rescheduled: 0, new_consultations: 0, follow_ups: 0 };
    vi.mocked(reportsApi.dashboard).mockResolvedValue(dashboardAnswer({ appointments: empty }));
    render();
    await expand();
    expect(await screen.findByText(t('dashboard.glance.empty_day'))).toBeInTheDocument();
    expect(screen.queryByTestId('glance-progress')).toBeNull();
    expect(screen.getByRole('link', { name: t('dashboard.glance.book') })).toHaveAttribute('href', '/appointments');
  });

  it('reads in Arabic, with Arabic-Indic digits', async () => {
    await switchLanguage('ar');
    render();
    await expand();
    expect(await screen.findByRole('region', { name: 'اليوم في لمحة' })).toBeInTheDocument();
    await waitFor(() => expect(tile('appointments')).toHaveTextContent('١١'));
    expect(tile('appointments')).toHaveTextContent('موعد واحد أُعيدت جدولته');
  });

  describe('the figures start folded at every screen height', () => {
    const screenHeight = (tall: boolean) => {
      window.matchMedia = vi.fn((query: string) => ({
        matches: query.includes('min-height') ? tall : true,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })) as unknown as typeof window.matchMedia;
    };
    const original = window.matchMedia;
    afterEach(() => {
      window.matchMedia = original;
    });

    it('on a 768-pixel-high screen: one line of the key figures, Show details opens the full card and Hide details folds it', async () => {
      const user = userEvent.setup();
      screenHeight(false);
      render();
      const glance = within(await card());
      const line = await glance.findByTestId('glance-summary');
      expect(line).toHaveTextContent(/Appointments\s*11/);
      expect(line).toHaveTextContent(t('dashboard.glance.revenue_today'));
      expect(screen.queryByTestId('glance-appointments')).toBeNull();

      await user.click(glance.getByRole('button', { name: 'Show details' }));
      expect(await screen.findByTestId('glance-appointments')).toBeInTheDocument();
      expect(screen.queryByTestId('glance-summary')).toBeNull();
      await user.click(glance.getByRole('button', { name: 'Hide details' }));
      expect(await screen.findByTestId('glance-summary')).toBeInTheDocument();
    });

    it('on a tall screen the summary shows first, and details open only on request', async () => {
      const user = userEvent.setup();
      screenHeight(true);
      render();
      const glance = within(await card());
      expect(await glance.findByTestId('glance-summary')).toBeInTheDocument();
      expect(screen.queryByTestId('glance-appointments')).toBeNull();
      const show = glance.getByRole('button', { name: 'Show details' });
      expect(show).toHaveAttribute('aria-expanded', 'false');
      await user.click(show);
      expect(await screen.findByTestId('glance-appointments')).toBeInTheDocument();
      await user.click(glance.getByRole('button', { name: 'Hide details' }));
      expect(await screen.findByTestId('glance-summary')).toBeInTheDocument();
    });
  });
});
