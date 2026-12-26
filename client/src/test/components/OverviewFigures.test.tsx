import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OverviewFigures } from '../../components/reports/OverviewFigures';
import * as reportsApi from '../../api/reports';
import { ApiError } from '../../api/client';
import { renderPage } from '../render';

vi.mock('../../api/reports');

/**
 * 079 WP-13 T081-01/T081-02: the composed overview and a figure's depth, on the screen.
 *
 * What is asserted is what the screen must not undo from the server: a figure the answer omits is **not** drawn as a zero, a balance is labelled as of
 * now rather than with the period, and a refusal is decided by its **code** - the same code with a sentence in another language has to behave the same,
 * which is the only way to know the screen is not reading the sentence.
 */
const mocked = vi.mocked(reportsApi);

const figure = (over: Partial<reportsApi.OverviewFigure> = {}): reportsApi.OverviewFigure => ({
  value: '115.00',
  source: 'revenue',
  level: 'branch',
  branch_id: 'branch-1',
  window: { from: '2026-02-01', to: '2026-02-10' },
  ...over,
});

const answer = (figures: Record<string, reportsApi.OverviewFigure>): reportsApi.OverviewAnswer => ({
  generated_at: '2026-02-10T07:00:00.000Z',
  scope: 'all',
  currency: 'SAR',
  filters: { from: '2026-02-01', to: '2026-02-10', branch_id: 'branch-1' },
  figures,
});

const refusal = (status: number, code: string, message: string) =>
  new ApiError(status, message, {}, undefined, undefined, undefined, [{ field: 'figure', message, code }]);

beforeEach(() => {
  vi.clearAllMocks();
  mocked.overview.mockResolvedValue(
    answer({
      'totals.collected': figure(),
      // A balance: the server says it has no window, because it is true as of now.
      'totals.outstanding': figure({ value: '100.00', source: 'outstanding', window: null }),
      total: figure({ value: 4, source: 'appointments' }),
    })
  );
});

describe('the overview on the dashboard', () => {
  it('draws the figures the answer carries and never turns an absent one into a zero', async () => {
    // The doctor's scope has no outstanding report, so the answer handed to this case simply does not carry its keys - which is what the server does.
    // The shared fixture does carry them, so this case has to narrow it rather than assert against a fixture that contradicts the comment.
    mocked.overview.mockResolvedValueOnce(answer({ 'totals.collected': figure(), total: figure({ value: 4, source: 'appointments' }) }));
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);

    expect(await screen.findByTestId('figure-totals.collected')).toHaveTextContent('115.00 SAR');
    expect(screen.getByTestId('figure-total')).toHaveTextContent('4');
    // The doctor's scope has no outstanding figures, so the key is not on the answer at all - and no 0 appears in its place.
    expect(screen.queryByTestId('figure-totals.outstanding')).toBeNull();
    expect(screen.queryByTestId('figure-totals.patients')).toBeNull();
  });

  it('labels a balance as of now and a period figure with its period', async () => {
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);

    await screen.findByTestId('figure-totals.outstanding');
    const outstanding = screen.getByTestId('figure-totals.outstanding').closest('button');
    const collected = screen.getByTestId('figure-totals.collected').closest('button');

    expect(outstanding).toHaveTextContent('As of now');
    expect(outstanding).not.toHaveTextContent('2026-02-01');
    // The period figure says which period, so the two labels cannot be confused.
    expect(collected).toHaveTextContent('2026-02-01');
  });

  it('opens a figure into its breakdown and its rows, from one drill answer', async () => {
    mocked.overviewDrill.mockResolvedValue({
      generated_at: '2026-02-10T07:00:00.000Z',
      scope: 'all',
      currency: 'SAR',
      filters: { from: '2026-02-01', to: '2026-02-10', branch_id: 'branch-1' },
      figure: { key: 'totals.collected', ...figure() },
      breakdown: {
        rows: [
          { key: '2026-02-01..2026-02-10', label: null, value: '115.00' },
        ],
        total: '115.00',
        truncated: false,
      },
      rows: {
        rows: [
          { key: 'cash', label: null, value: '100.00' },
          { key: 'card', label: null, value: '15.00' },
        ],
        total: '115.00',
        truncated: true,
      },
    });

    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    await userEvent.click(await screen.findByTestId('figure-totals.collected'));

    expect(await screen.findByText('cash')).toBeInTheDocument();
    expect(screen.getByText('card')).toBeInTheDocument();
    // The rows are a page of a longer set and say so, rather than reading as the whole population.
    expect(screen.getByText('First page only')).toBeInTheDocument();
  });

  it('says a figure has no depth behind it, and decides that by the code rather than the sentence', async () => {
    // The sentence is in a language the screen never shows; only the code is the same. If the screen read the message, this would fail.
    mocked.overviewDrill.mockRejectedValue(refusal(422, 'figure_has_no_depth', 'التقرير يحمل هذا الرقم كرقم واحد'));

    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    await userEvent.click(await screen.findByTestId('figure-totals.collected'));

    expect(await screen.findByText(/one total in its report/)).toBeInTheDocument();
    expect(screen.queryByText('Breakdown')).toBeNull();
  });

  it('draws the rows behind a rate as the counts they are, not as percentages', async () => {
    // The figure is a rate; the rows under it are statuses. Deciding the row's format from the figure's key drew 2 completed appointments as 200%,
    // which is a wrong number rather than a wrong label - so the row's own value decides, and a number there is a count.
    mocked.overview.mockResolvedValue(answer({ no_show_rate: figure({ value: 0.25, source: 'appointments' }) }));
    mocked.overviewDrill.mockResolvedValue({
      generated_at: '2026-02-10T07:00:00.000Z',
      scope: 'all',
      currency: 'SAR',
      filters: { from: '2026-02-01', to: '2026-02-10', branch_id: 'branch-1' },
      figure: { key: 'no_show_rate', ...figure({ value: 0.25, source: 'appointments' }) },
      rows: {
        rows: [
          { key: 'completed', label: null, value: 2 },
          { key: 'no_show', label: null, value: 1 },
        ],
        total: 3,
        truncated: false,
      },
      denominator: { path: 'settled', value: 3, from_rows: 3 },
    });

    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    // The figure itself is a rate and reads as one.
    expect(await screen.findByTestId('figure-no_show_rate')).toHaveTextContent('25%');
    await userEvent.click(screen.getByTestId('figure-no_show_rate'));

    expect(await screen.findByText('completed')).toBeInTheDocument();
    // 2 completed appointments, not 200%.
    expect(screen.getByText('completed').closest('li')).toHaveTextContent('2');
    expect(screen.queryByText('200%')).toBeNull();
    expect(screen.getByText('no_show').closest('li')).toHaveTextContent('1');
  });

  it('says nothing rather than inventing a figure for a report that answered nothing, and says a failure is a failure', async () => {
    // A figure the report answered nothing for is refused, and the screen shows neither a depth nor a failure: it simply has nothing to open.
    mocked.overviewDrill.mockRejectedValueOnce(refusal(404, 'figure_not_on_answer', 'nothing here'));
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    await userEvent.click(await screen.findByTestId('figure-totals.collected'));
    // Positive assertion first, so this cannot pass on the first tick before the refusal has been handled.
    await waitFor(() => expect(mocked.overviewDrill).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/one total in its report/)).toBeNull();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();

    // An error with no code is not a refusal this screen understands: it says the detail failed rather than guessing which one it was.
    mocked.overviewDrill.mockRejectedValueOnce(new ApiError(500, 'boom'));
    await userEvent.click(screen.getByTestId('figure-totals.collected'));
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
  });

  it('tells a failed load apart from an empty answer', async () => {
    // "Nothing to show" for a request that failed is a lie the reader cannot see through.
    mocked.overview.mockRejectedValueOnce(new ApiError(500, 'boom'));
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    expect(await screen.findByText(/could not be loaded|overview could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('Nothing to show for this period.')).toBeNull();

    mocked.overview.mockResolvedValueOnce(answer({}));
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    expect(await screen.findByText('Nothing to show for this period.')).toBeInTheDocument();
  });
});
