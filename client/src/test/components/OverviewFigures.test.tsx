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

type FigureKind = 'money' | 'count' | 'rate';

/**
 * The kind is required, not defaulted: a helper whose default is `money` silently mislabels every fixture that omits it, and it
 * did - `no_show_rate` was built with a numeric 0.25 and no kind, so it was drawn as money (`0.3`) while the case asserted `25%`.
 * A fixture that has to name its kind cannot inherit the wrong one.
 */
const figure = (over: Partial<reportsApi.OverviewFigure> & { kind: FigureKind }): reportsApi.OverviewFigure => ({
  value: '115.00',
  source: 'revenue',
  level: 'branch',
  branch_id: 'branch-1',
  window: { from: '2026-02-01', to: '2026-02-10' },
  ...over,
});

/** A figure as an older server sends it: no kind at all. The one shape a fixture cannot express through `figure()`. */
const figureWithoutKind = (over: Partial<reportsApi.OverviewFigure> = {}): reportsApi.OverviewFigure => {
  const built = figure({ ...over, kind: 'count' });
  delete built.kind;
  return built;
};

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
      'totals.collected': figure({ kind: 'money' }),
      // A balance: the server says it has no window, because it is true as of now.
      'totals.outstanding': figure({ value: '100.00', source: 'outstanding', kind: 'money', window: null }),
      total: figure({ value: 4, source: 'appointments', kind: 'count' }),
    })
  );
});

/**
 * 2026-12-31: the overview opens compact - the figures on one line, the tiles and their depth behind *Show details* - so a case that reads a
 * tile (its period, its drill) opens the details first. The toggle is absent on an empty or failed answer, where there is nothing to open.
 */
const openDetails = async () => {
  // The figures arrive after the first render, and the toggle appears with them; an empty or failed answer has no summary at all.
  const summary = await screen.findByTestId('overview-summary').catch(() => null);
  if (!summary) return;
  await userEvent.click(screen.getByRole('button', { name: /Show details/i }));
};

describe('the overview on the dashboard', () => {
  it('draws the figures the answer carries and never turns an absent one into a zero', async () => {
    // The doctor's scope has no outstanding report, so the answer handed to this case simply does not carry its keys - which is what the server does.
    // The shared fixture does carry them, so this case has to narrow it rather than assert against a fixture that contradicts the comment.
    mocked.overview.mockResolvedValueOnce(answer({ 'totals.collected': figure({ kind: 'money' }), total: figure({ value: 4, source: 'appointments', kind: 'count' }) }));
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    await openDetails();

    expect(await screen.findByTestId('figure-totals.collected')).toHaveTextContent('115.00 SAR');
    expect(screen.getByTestId('figure-total')).toHaveTextContent('4');
    // The doctor's scope has no outstanding figures, so the key is not on the answer at all - and no 0 appears in its place.
    expect(screen.queryByTestId('figure-totals.outstanding')).toBeNull();
    expect(screen.queryByTestId('figure-totals.patients')).toBeNull();
  });

  it('opens compact, with the figures on one line and the tiles behind *Show details*', async () => {
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);

    // The summary line carries the figures themselves - the block is not a link to them.
    const summary = await screen.findByTestId('overview-summary');
    expect(summary).toHaveTextContent('115.00 SAR');
    expect(summary).toHaveTextContent('4');
    // Compact means no tiles: the figure is a value on the line, not a card to open, until the reader asks for the detail.
    expect(screen.getByTestId('figure-totals.collected').closest('button')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /Show details/i }));
    const tile = screen.getByTestId('figure-totals.collected').closest('button');
    expect(tile).not.toBeNull();
    // And back: the same figures, no tiles, one click.
    await userEvent.click(screen.getByRole('button', { name: /Hide details/i }));
    expect(screen.getByTestId('figure-totals.collected').closest('button')).toBeNull();
  });

  it('labels a balance as of now and a period figure with its period', async () => {
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    await openDetails();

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
      figure: { key: 'totals.collected', ...figure({ kind: 'money' }) },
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
    await openDetails();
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
    await openDetails();
    await userEvent.click(await screen.findByTestId('figure-totals.collected'));

    expect(await screen.findByText(/one total in its report/)).toBeInTheDocument();
    expect(screen.queryByText('Breakdown')).toBeNull();
  });

  it('formats a figure by the kind the server declares, not by its name', async () => {
    // The render that found this: `registrations = 18` drawn as 1800%, because the formatter looked for "ratio" in the key and "regis-tratio-ns" has one.
    mocked.overview.mockResolvedValueOnce(
      answer({
        registrations: figure({ value: 18, source: 'patients', kind: 'count' }),
        'totals.collection_ratio': figure({ value: 0.75, source: 'revenue', kind: 'rate' }),
        'totals.collected': figure({ value: '158642.50', kind: 'money' }),
      })
    );
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    await openDetails();

    expect(await screen.findByTestId('figure-registrations')).toHaveTextContent('18');
    expect(screen.getByTestId('figure-registrations')).not.toHaveTextContent('%');
    expect(screen.getByTestId('figure-totals.collection_ratio')).toHaveTextContent('75%');
    // Money keeps its own digits and gains the reader's separators: a five-figure balance has to be readable at a glance.
    expect(screen.getByTestId('figure-totals.collected')).toHaveTextContent('158,642.50 SAR');
  });

  it('treats a number from a server that sends no kind as a count, never as a rate', async () => {
    // An older server is the one case where the kind is missing. A count drawn as a count loses nothing; a count drawn as a rate invents a number.
    mocked.overview.mockResolvedValueOnce(answer({ registrations: figureWithoutKind({ value: 18, source: 'patients' }) }));
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    await openDetails();

    expect(await screen.findByTestId('figure-registrations')).toHaveTextContent('18');
    expect(screen.getByTestId('figure-registrations')).not.toHaveTextContent('%');
  });

  it('draws the rows behind a rate as the counts they are, not as percentages', async () => {
    // The figure is a rate; the rows under it are statuses. Deciding the row's format from the figure's key drew 2 completed appointments as 200%,
    // which is a wrong number rather than a wrong label - so the row's own value decides, and a number there is a count.
    mocked.overview.mockResolvedValue(answer({ no_show_rate: figure({ value: 0.25, source: 'appointments', kind: 'rate' }) }));
    mocked.overviewDrill.mockResolvedValue({
      generated_at: '2026-02-10T07:00:00.000Z',
      scope: 'all',
      currency: 'SAR',
      filters: { from: '2026-02-01', to: '2026-02-10', branch_id: 'branch-1' },
      figure: { key: 'no_show_rate', ...figure({ value: 0.25, source: 'appointments', kind: 'rate' }) },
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
    await openDetails();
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
    await openDetails();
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
    await openDetails();
    expect(await screen.findByText(/could not be loaded|overview could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('Nothing to show for this period.')).toBeNull();

    mocked.overview.mockResolvedValueOnce(answer({}));
    renderPage(<OverviewFigures from="2026-02-01" to="2026-02-10" />);
    await openDetails();
    expect(await screen.findByText('Nothing to show for this period.')).toBeInTheDocument();
  });
});
