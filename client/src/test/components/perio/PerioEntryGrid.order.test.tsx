import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PerioEntryGrid } from '../../../components/perio/PerioEntryGrid';
import type { PerioExamDetail, PerioTooth, SaveToothResult } from '../../../api/perio';
import { resetPreferences, setPreference } from '../../../preferences/store';

/**
 * 021 US10 (FR-064-066, FR-069, research R19/R20, T099): the probing order/pairs preference, row-header
 * fill/paint and the highlight switches.
 */
const makeTooth = (n: number, over: Partial<PerioTooth> = {}): PerioTooth => ({
  tooth_number: n,
  skipped: false,
  implant: false,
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

const makeExam = (over: Partial<Record<number, Partial<PerioTooth>>> = {}): PerioExamDetail => ({
  id: 'e1',
  exam_date: '2026-09-30',
  status: 'draft',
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

const saved = (n: number): SaveToothResult => ({ tooth: makeTooth(n, { updated_at: '2026-09-30T09:00:00.000Z' }), overwritten: false });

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

beforeEach(() => resetPreferences());

describe('<PerioEntryGrid> probing order and pairs (R19)', () => {
  it('starts on the margin cell and pairs GM then PD at the same site before moving on, in pairs mode', () => {
    act(() => setPreference('perio_entry_mode', 'pairs'));
    setup();
    expect(cell('1:gm:db')).toHaveAttribute('tabindex', '0');
    focusCell('1:gm:db');
    digit(2);
    expect(cell('1:gm:db')).toHaveTextContent('2');
    expect(active()).toBe('1:pd:db');
    digit(3);
    expect(cell('1:pd:db')).toHaveTextContent('3');
    // Next site, starting with margin again.
    expect(active()).toBe('1:gm:b');
  });

  it('keeps the all-depths-then-margins behaviour by default (passes)', () => {
    setup();
    expect(cell('1:pd:db')).toHaveAttribute('tabindex', '0');
    focusCell('1:pd:db');
    digit(3);
    expect(active()).toBe('1:pd:b');
  });

  it('follows the Bern order on the lower arch (buccal before lingual)', () => {
    act(() => setPreference('perio_probing_order', 'bern'));
    setup();
    focusCell('17:pd:db');
    // In Bern order tooth 17's buccal sites (db, b, mb) come right after the upper arch — no lingual pass first.
    digit(1);
    digit(1);
    digit(1);
    expect(active()).toBe('18:pd:db');
  });
});

describe('<PerioEntryGrid> row-header fill/paint (FR-066)', () => {
  it('fills a bleeding row for the tooth side on click, and clears it on Shift-click', async () => {
    const user = userEvent.setup();
    setup();
    const header = document.querySelector('[data-row-header="u-b-marks"]') as HTMLElement;
    await user.click(header);
    expect(cell('1:marks:db')).toHaveAttribute('data-bleeding', 'true');
    expect(cell('16:marks:mb')).toHaveAttribute('data-bleeding', 'true');

    fireEvent.click(header, { shiftKey: true });
    expect(cell('1:marks:db')).not.toHaveAttribute('data-bleeding');
  });

  it('fills a row with Space on the focused row header, and announces it', () => {
    setup();
    const header = document.querySelector('[data-row-header="u-b-marks"]') as HTMLElement;
    act(() => header.focus());
    fireEvent.keyDown(header, { code: 'Space', key: ' ' });
    expect(cell('1:marks:db')).toHaveAttribute('data-bleeding', 'true');
    expect(screen.getByTestId('perio-announce')).toHaveTextContent(/filled|تعبئة/i);
  });

  it('paints bleeding across dragged site cells without affecting the first (clicked) cell twice', () => {
    setup();
    const a = cell('1:marks:db');
    const b = cell('1:marks:b');
    const c = cell('1:marks:mb');
    fireEvent.pointerDown(a);
    fireEvent.click(a);
    fireEvent.pointerEnter(b);
    fireEvent.pointerEnter(c);
    fireEvent.pointerUp(window);
    expect(a).toHaveAttribute('data-bleeding', 'true');
    expect(b).toHaveAttribute('data-bleeding', 'true');
    expect(c).toHaveAttribute('data-bleeding', 'true');
  });
});

describe('<PerioEntryGrid> highlight switches (FR-069)', () => {
  it('marks plaque, bleeding and deep-pocket cells when their highlight is on', async () => {
    const user = userEvent.setup();
    act(() => setPreference('perio_indices', ['plaque']));
    const exam = makeExam({
      1: {
        sites: {
          db: {
            probing_depth: 6, gingival_margin: 0, bleeding: true, suppuration: false, attachment_level: 6,
            plaque: true, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: null,
          },
        },
      },
    });
    setup({ exam });

    await user.click(screen.getByRole('button', { name: 'Bleeding' }));
    expect(cell('1:marks:db')).toHaveAttribute('data-highlighted', 'true');
    expect(cell('1:marks:b')).not.toHaveAttribute('data-highlighted');

    await user.click(screen.getByRole('button', { name: 'Bleeding' })); // off
    expect(cell('1:marks:db')).not.toHaveAttribute('data-highlighted');

    await user.click(screen.getByRole('button', { name: '6 mm or more' }));
    expect(cell('1:pd:db')).toHaveAttribute('data-highlighted', 'true');

    await user.click(screen.getByRole('button', { name: '6 mm or more' })); // off
    await user.click(screen.getByRole('button', { name: 'Plaque' }));
    expect(cell('1:plaque:db')).toHaveAttribute('data-highlighted', 'true');
  });
});
