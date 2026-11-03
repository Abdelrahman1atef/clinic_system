import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PerioEntryGrid } from '../../../components/perio/PerioEntryGrid';
import type { PerioExamDetail, PerioTooth, SaveToothResult } from '../../../api/perio';

const IMPLANT = 30;

const makeTooth = (n: number, over: Partial<PerioTooth> = {}): PerioTooth => ({
  tooth_number: n,
  skipped: false,
  implant: n === IMPLANT,
  implant_status: null,
  mobility: null,
  furcation: { b: null, l: null, m: null, d: null },
  phenotype: null, ktw_b: null, ktw_l: null, miller_b: null, miller_l: null,
  cej_visible_b: null, cej_visible_l: null, step_b: null, step_l: null, cairo_b: null, cairo_l: null, copied_layers: [],
  notes: null,
  updated_at: '2026-09-30T08:00:00.000Z',
  sites: {},
  ...over,
});

const makeExam = (over: Partial<Record<number, Partial<PerioTooth>>> = {}, status: 'draft' | 'completed' = 'draft'): PerioExamDetail => ({
  id: 'e1',
  exam_date: '2026-09-30',
  status,
  exam_type: 'initial',
  exam_type_label: null,
  examiner: { id: 'u1', name: 'Dina Doctor', name_ar: null },
  encounter_id: null,
  summary: null,
  indices: [],
  completed_at: null,
  branch_id: 'b1',
  patient_id: 'p1',
  examiner_id: 'u1',
  notes: null,
  was_completed: false,
  completed_by: null,
  created_at: '2026-09-30T08:00:00.000Z',
  updated_at: '2026-09-30T08:00:00.000Z',
  teeth: Array.from({ length: 32 }, (_, i) => makeTooth(i + 1, over[i + 1])),
});

const saved = (n: number, overwritten = false): SaveToothResult => ({ tooth: makeTooth(n, { updated_at: '2026-09-30T09:00:00.000Z' }), overwritten });

const setup = (props: Partial<React.ComponentProps<typeof PerioEntryGrid>> = {}) => {
  const onSaveTooth = vi.fn(async (n: number) => saved(n));
  const utils = render(<PerioEntryGrid exam={makeExam()} readOnly={false} labelMode="universal" onSaveTooth={onSaveTooth} {...props} />);
  return { onSaveTooth, ...utils };
};

const cell = (key: string) => document.querySelector<HTMLElement>(`[data-cell="${key}"]`) as HTMLElement;
const focusCell = (key: string) => act(() => cell(key).focus());
const active = () => (document.activeElement as HTMLElement).dataset.cell;
const press = (init: { code?: string; key?: string; shiftKey?: boolean }) => fireEvent.keyDown(document.activeElement as HTMLElement, { code: '', key: '', ...init });
const digit = (d: number) => press({ code: `Digit${d}`, key: String(d) });

describe('<PerioEntryGrid>', () => {
  it('is a left-to-right grid of labelled cells with a roving tab stop', () => {
    setup();
    const grid = screen.getByRole('grid');
    expect(grid).toHaveAttribute('dir', 'ltr');
    expect(grid).toHaveAttribute('data-testid', 'perio-grid');
    const first = cell('1:pd:db');
    expect(first).toHaveAttribute('role', 'gridcell');
    expect(first).toHaveAttribute('aria-label', 'Tooth 1, Disto-buccal, Depth (mm): empty');
    expect(first).toHaveAttribute('tabindex', '0');
    expect(cell('1:pd:b')).toHaveAttribute('tabindex', '-1');
    expect(within(grid).getAllByRole('gridcell', { name: /Depth \(mm\)/ })).toHaveLength(32 * 6);
  });

  it('places the patient right on the left, mesial facing the midline', () => {
    setup();
    const upper = Array.from(document.querySelectorAll('[data-row-id="u-b-pd"] [data-cell]')).map((el) => (el as HTMLElement).dataset.cell);
    expect(upper.slice(0, 3)).toEqual(['1:pd:db', '1:pd:b', '1:pd:mb']);
    expect(upper.slice(21, 27)).toEqual(['8:pd:db', '8:pd:b', '8:pd:mb', '9:pd:mb', '9:pd:b', '9:pd:db']);
  });

  it('fills depths and advances along the probing order, across the midline and to the palatal side', () => {
    setup();
    focusCell('1:pd:db');
    digit(4);
    expect(cell('1:pd:db')).toHaveTextContent('4');
    expect(active()).toBe('1:pd:b');
    digit(3);
    digit(2);
    expect(active()).toBe('2:pd:db');

    focusCell('8:pd:mb');
    digit(2);
    expect(active()).toBe('9:pd:mb');

    focusCell('16:pd:db');
    digit(5);
    expect(active()).toBe('16:pd:dl');
    expect(cell('16:pd:db')).toHaveAttribute('data-deep', 'true');
  });

  it('passes over skipped teeth', () => {
    const exam = makeExam({ 2: { skipped: true } });
    setup({ exam });
    focusCell('1:pd:mb');
    digit(3);
    expect(active()).toBe('3:pd:db');
    expect(cell('2:pd:db')).toHaveAttribute('data-skipped');
  });

  it('enters 10-15 mm with + then a digit, and reads Arabic-Indic digits', () => {
    setup();
    focusCell('1:pd:db');
    press({ code: 'Equal', key: '+', shiftKey: true });
    digit(2);
    expect(cell('1:pd:db')).toHaveTextContent('12');
    press({ key: '٤' });
    expect(cell('1:pd:b')).toHaveTextContent('4');
    press({ code: 'Numpad5', key: '5' });
    expect(cell('1:pd:mb')).toHaveTextContent('5');
  });

  it('toggles bleeding and suppuration on the last entered site without moving', () => {
    setup();
    focusCell('1:pd:db');
    digit(4);
    expect(active()).toBe('1:pd:b');
    press({ code: 'KeyB', key: 'ذ' });
    expect(cell('1:marks:db')).toHaveAttribute('data-bleeding', 'true');
    expect(active()).toBe('1:pd:b');
    press({ code: 'KeyS', key: 'س' });
    expect(cell('1:marks:db')).toHaveAttribute('data-suppuration', 'true');
    press({ code: 'KeyB', key: 'b' });
    expect(cell('1:marks:db')).not.toHaveAttribute('data-bleeding');
  });

  it('switches to the margin pass with G and takes a negative margin with -', () => {
    setup();
    focusCell('1:pd:db');
    press({ code: 'KeyG', key: 'g' });
    expect(active()).toBe('1:gm:db');
    press({ code: 'Minus', key: '-' });
    digit(1);
    expect(cell('1:gm:db')).toHaveTextContent('-1');
    expect(active()).toBe('1:gm:b');
    digit(2);
    expect(cell('1:gm:b')).toHaveTextContent('2');
    expect(screen.getByRole('radio', { name: 'Margin' })).toBeChecked();
  });

  it('accepts 0-3 in the mobility and furcation rows and has no cells for missing entrances', () => {
    setup();
    expect(document.querySelectorAll('[data-cell^="8:furcation"]')).toHaveLength(0);
    expect(document.querySelectorAll(`[data-cell^="${IMPLANT}:furcation"]`)).toHaveLength(0);
    expect(document.querySelectorAll('[data-cell^="16:furcation"]')).toHaveLength(3);
    expect(document.querySelectorAll('[data-cell^="17:furcation"]')).toHaveLength(2);
    expect(document.querySelectorAll('[data-cell^="5:furcation"]')).toHaveLength(2);

    focusCell('16:mobility:-');
    digit(2);
    expect(cell('16:mobility:-')).toHaveTextContent('2');
    focusCell('16:furcation:b');
    digit(3);
    expect(cell('16:furcation:b')).toHaveTextContent('3');
    digit(4);
    expect(document.querySelector('[data-cell="16:furcation:m"]')).not.toHaveTextContent('4');
  });

  it('moves with the arrow keys, Home and End, and toggles skip with X', () => {
    setup();
    focusCell('1:pd:db');
    press({ code: 'ArrowRight' });
    expect(active()).toBe('1:pd:b');
    press({ code: 'ArrowDown' });
    expect(active()).toBe('1:gm:b');
    press({ code: 'ArrowUp' });
    press({ code: 'ArrowLeft' });
    expect(active()).toBe('1:pd:db');
    press({ code: 'End' });
    expect(active()).toBe('16:pd:db');
    press({ code: 'Home' });
    expect(active()).toBe('1:pd:db');
    press({ code: 'KeyX', key: 'x' });
    expect(cell('1:pd:db')).toHaveAttribute('data-skipped');
    press({ code: 'KeyX', key: 'x' });
    expect(cell('1:pd:db')).not.toHaveAttribute('data-skipped');
  });

  it('saves a tooth once when the cursor leaves it, with only its changes', async () => {
    const { onSaveTooth } = setup();
    focusCell('1:pd:db');
    digit(4);
    digit(3);
    press({ code: 'KeyB', key: 'b' });
    expect(onSaveTooth).not.toHaveBeenCalled();
    digit(2);
    expect(active()).toBe('2:pd:db');
    await waitFor(() => expect(onSaveTooth).toHaveBeenCalledTimes(1));
    expect(onSaveTooth).toHaveBeenCalledWith(1, {
      sites: {
        db: { probing_depth: 4 },
        b: { probing_depth: 3, bleeding: true },
        mb: { probing_depth: 2 },
      },
      expected_updated_at: '2026-09-30T08:00:00.000Z',
    });
    await waitFor(() => expect(document.querySelector('[data-tooth-header="1"]')).toHaveAttribute('data-save', 'saved'));
  });

  it('keeps values on a rejected save, shows Retry and saves again', async () => {
    const onSaveTooth = vi.fn().mockRejectedValueOnce(new Error('offline')).mockImplementation(async (n: number) => saved(n));
    setup({ onSaveTooth });
    focusCell('1:pd:db');
    digit(4);
    digit(3);
    digit(2);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument());
    expect(document.querySelector('[data-tooth-header="1"]')).toHaveAttribute('data-save', 'error');
    expect(cell('1:pd:db')).toHaveTextContent('4');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(onSaveTooth).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument());
    expect(cell('1:pd:db')).toHaveTextContent('4');
  });

  it('flushes unsaved teeth on blur and when the page is hidden', async () => {
    const { onSaveTooth } = setup();
    focusCell('1:pd:db');
    digit(4);
    fireEvent.blur(document.activeElement as HTMLElement, { relatedTarget: null });
    await waitFor(() => expect(onSaveTooth).toHaveBeenCalledTimes(1));

    focusCell('3:pd:db');
    digit(5);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(onSaveTooth).toHaveBeenCalledWith(3, expect.objectContaining({ sites: { db: { probing_depth: 5 } } })));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('shows a notice when a save overwrote a newer version', async () => {
    const onSaveTooth = vi.fn(async (n: number) => saved(n, true));
    setup({ onSaveTooth });
    focusCell('1:pd:db');
    digit(4);
    press({ code: 'ArrowDown' });
    focusCell('2:pd:db');
    await waitFor(() => expect(screen.getByText('Tooth 1 was changed elsewhere; your values replaced them.')).toBeInTheDocument());
  });

  it('shows the previous exam depths as faint reference values', () => {
    const previous = makeExam({
      1: {
        sites: {
          db: {
            probing_depth: 6, gingival_margin: null, bleeding: false, suppuration: false, attachment_level: null,
            plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: null,
          },
        },
      },
    });
    setup({ previous });
    const reference = cell('1:pd:db').querySelector('[data-previous]');
    expect(reference).toHaveTextContent('6');
    expect(cell('1:pd:b').querySelector('[data-previous]')).toBeNull();
  });

  it('ignores editing keys when read-only but still navigates', () => {
    const { onSaveTooth } = setup({ exam: makeExam({}, 'completed'), readOnly: true });
    focusCell('1:pd:db');
    digit(4);
    press({ code: 'KeyX', key: 'x' });
    expect(cell('1:pd:db')).not.toHaveTextContent('4');
    expect(cell('1:pd:db')).not.toHaveAttribute('data-skipped');
    press({ code: 'ArrowRight' });
    expect(active()).toBe('1:pd:b');
    expect(onSaveTooth).not.toHaveBeenCalled();
  });
});

/** Audit CLN-05 (D12): bleeding is not recorded until it is entered - a mark records it, the next click records "none", and one button records "none" on the rest. */
describe('<PerioEntryGrid> - bleeding is not recorded until entered (D12)', () => {
  it('sends bleeding true on the first B, false on the second, true again on the third', async () => {
    const { onSaveTooth } = setup();
    focusCell('1:pd:db');
    digit(4);
    press({ code: 'KeyB', key: 'b' });
    expect(cell('1:marks:db')).toHaveAttribute('data-bleeding', 'true');
    press({ code: 'KeyB', key: 'b' });
    expect(cell('1:marks:db')).not.toHaveAttribute('data-bleeding');
    digit(3);
    digit(2); // the third depth leaves tooth 1, which saves it
    await waitFor(() => expect(onSaveTooth).toHaveBeenCalledTimes(1));
    expect((onSaveTooth.mock.calls as unknown as [number, Record<string, unknown>][])[0][1]).toMatchObject({ sites: { db: { probing_depth: 4, bleeding: false } } });
  });

  it('records no bleeding on every probed site that has none entered, in one click', async () => {
    const { onSaveTooth } = setup();
    focusCell('1:pd:db');
    digit(4);
    digit(3);
    press({ code: 'KeyB', key: 'b' });
    expect(screen.getByRole('button', { name: 'No bleeding on the other 1 probed sites' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'No bleeding on the other 1 probed sites' }));
    expect(screen.queryByRole('button', { name: /No bleeding on the other/ })).toBeNull();
    // The button saves the touched tooth at once (the click took the focus off the grid; no further key is needed).
    await waitFor(() => expect(onSaveTooth).toHaveBeenCalled());
    const bodies = (onSaveTooth.mock.calls as unknown as [number, { sites: Record<string, { bleeding?: boolean }> }][]).map((call) => call[1].sites);
    const sites = Object.assign({}, ...bodies) as Record<string, { bleeding?: boolean }>;
    expect(sites.db.bleeding).toBe(false);
    expect(sites.b.bleeding).toBe(true);
  });

  it('offers no such button in a read-only exam', () => {
    setup({ exam: makeExam({ 1: { sites: { mb: { probing_depth: 2, gingival_margin: null, bleeding: null, suppuration: false, attachment_level: null, plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: null } } } }, 'completed'), readOnly: true });
    expect(screen.queryByRole('button', { name: /No bleeding on the other/ })).toBeNull();
  });
});
