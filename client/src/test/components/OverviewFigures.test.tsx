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

  it('shows nothing at all for a figure the report answered nothing for, and a plain failure for anything else', async () => {
    mocked.overviewDrill.mockRejectedValueOnce(refusal(404, 'figure_not_on_answer', 'nothing here'));
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    await userEvent.click(await screen.findByTestId('figure-totals.collected'));
    await waitFor(() => expect(screen.queryByText(/could not be loaded/)).toBeNull());
    expect(screen.queryByText(/one total in its report/)).toBeNull();

    // An error with no code is not a refusal this screen understands: it says so instead of guessing which one it was.
    mocked.overviewDrill.mockRejectedValueOnce(new ApiError(500, 'boom'));
    await userEvent.click(screen.getByTestId('figure-totals.collected'));
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
  });
});
