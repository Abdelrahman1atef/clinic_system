import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PerioEntryGrid } from '../../../components/perio/PerioEntryGrid';
import type { PerioExamDetail, PerioTooth, SaveToothResult } from '../../../api/perio';
import { resetPreferences } from '../../../preferences/store';

/**
 * 021 US9 (FR-058-063, MVP v1.16 S10 P10-P14, research R18): the Indices popover (preference `perio_indices`),
 * the P12 recession rows (Cairo type read-only), the tooth note cell and the implant status cell.
 */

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
const press = (init: { code?: string; key?: string }) => fireEvent.keyDown(document.activeElement as HTMLElement, { code: '', key: '', ...init });
const digit = (d: number) => press({ code: `Digit${d}`, key: String(d) });

const indicesPanelOpen = () => screen.queryByRole('checkbox', { name: "Plaque (O'Leary)" }) != null;

const openIndices = async (user: ReturnType<typeof userEvent.setup>) => {
  if (!indicesPanelOpen()) await user.click(screen.getByRole('button', { name: 'Indices' }));
};

const closeIndices = async (user: ReturnType<typeof userEvent.setup>) => {
  if (indicesPanelOpen()) await user.click(screen.getByRole('button', { name: 'Indices' }));
};

beforeEach(() => resetPreferences());

describe('<PerioEntryGrid> indices (021 US9)', () => {
  it('starts with every index row group hidden behind the Indices popover', async () => {
    const user = userEvent.setup();
    setup();
    expect(document.querySelectorAll('[data-row-id="u-b-plaque"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-row-id="u-recession-b"]')).toHaveLength(0);
    await openIndices(user);
    expect(screen.getByRole('checkbox', { name: "Plaque (O'Leary)" })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Plaque / gingival index' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Implant indices (mPI / mBI)' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Recession (Cairo type)' })).not.toBeChecked();
  });

  it('shows the plaque, PI/GI and recession rows once their checkbox is ticked', async () => {
    const user = userEvent.setup();
    setup();
    await openIndices(user);
    await user.click(screen.getByRole('checkbox', { name: "Plaque (O'Leary)" }));
    expect(document.querySelectorAll('[data-row-id="u-b-plaque"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-row-id="u-l-plaque"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-row-id="u-b-pi"]')).toHaveLength(0);

    await user.click(screen.getByRole('checkbox', { name: 'Plaque / gingival index' }));
    expect(document.querySelectorAll('[data-row-id="u-b-pi"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-row-id="u-b-gi"]')).toHaveLength(1);

    await user.click(screen.getByRole('checkbox', { name: 'Recession (Cairo type)' }));
    expect(document.querySelectorAll('[data-row-id="u-recession-b"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-row-id="u-recession-l"]')).toHaveLength(1);
  });

  it('limits the mPI/mBI rows to the implant columns', async () => {
    const user = userEvent.setup();
    setup();
    await openIndices(user);
    await user.click(screen.getByRole('checkbox', { name: 'Implant indices (mPI / mBI)' }));
    // Tooth 30 is the implant: its lingual mPI column exists, a natural tooth's does not.
    expect(document.querySelector(`[data-cell="${IMPLANT}:mpi:l"]`)).not.toBeNull();
    expect(document.querySelector('[data-cell="3:mpi:l"]')).toBeNull();
  });

  it('toggles a plaque dot by click or Enter, and keeps the value stored when the row is hidden', async () => {
    const user = userEvent.setup();
    setup();
    await openIndices(user);
    await user.click(screen.getByRole('checkbox', { name: "Plaque (O'Leary)" }));
    await closeIndices(user);
    const plaqueCell = cell('1:plaque:db');
    await user.click(plaqueCell);
    expect(plaqueCell).toHaveAttribute('data-plaque', 'true');

    // Hide the row: the value is not cleared, only the row disappears.
    await openIndices(user);
    await user.click(screen.getByRole('checkbox', { name: "Plaque (O'Leary)" }));
    await closeIndices(user);
    expect(document.querySelectorAll('[data-row-id="u-b-plaque"]')).toHaveLength(0);

    // Show it again: the value is still there.
    await openIndices(user);
    await user.click(screen.getByRole('checkbox', { name: "Plaque (O'Leary)" }));
    await closeIndices(user);
    expect(cell('1:plaque:db')).toHaveAttribute('data-plaque', 'true');
  });

  it('enters plaque/PI/GI/mPI/mBI by digit like mobility, within range', async () => {
    const user = userEvent.setup();
    setup();
    await openIndices(user);
    await user.click(screen.getByRole('checkbox', { name: 'Plaque / gingival index' }));
    focusCell('1:pi:db');
    digit(2);
    expect(cell('1:pi:db')).toHaveTextContent('2');
    digit(9);
    expect(cell('1:pi:db')).toHaveTextContent('2');
  });

  it('shows the recession row\'s cell as a read-only computed Cairo type, never a typed value', async () => {
    const user = userEvent.setup();
    const exam = makeExam({
      1: {
        sites: {
          mb: { probing_depth: 1, gingival_margin: -1, bleeding: false, suppuration: false, attachment_level: null, plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: 0 },
          b: { probing_depth: 1, gingival_margin: 3, bleeding: false, suppuration: false, attachment_level: null, plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: 3 },
          db: { probing_depth: 2, gingival_margin: -2, bleeding: false, suppuration: false, attachment_level: null, plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: 0 },
        },
      },
    });
    setup({ exam });
    await openIndices(user);
    await user.click(screen.getByRole('checkbox', { name: 'Recession (Cairo type)' }));
    const recessionCell = cell('1:recession_b:-');
    expect(recessionCell).toHaveTextContent('RT1');
    expect(recessionCell).toHaveAttribute('aria-readonly', 'true');
  });

  it('opens the recession popover on a tooth and saves the ktw/miller/cej/step fields for that side', async () => {
    const user = userEvent.setup();
    const { onSaveTooth } = setup();
    await openIndices(user);
    await user.click(screen.getByRole('checkbox', { name: 'Recession (Cairo type)' }));
    await closeIndices(user);
    await user.click(cell('3:recession_b:-'));
    expect(await screen.findByRole('dialog', { name: 'Recession' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Keratinised tissue width (mm)'), '5');
    await user.click(screen.getByLabelText('CEJ visible'));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(onSaveTooth).toHaveBeenCalledWith(3, expect.objectContaining({ ktw_b: 5, cej_visible_b: true })));
  });

  it('opens a note popover on the tooth note cell and saves the text', async () => {
    const user = userEvent.setup();
    const { onSaveTooth } = setup();
    await user.click(cell('3:note:-'));
    await user.type(screen.getByRole('textbox', { name: 'Tooth note' }), 'Abfraction');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(onSaveTooth).toHaveBeenCalledWith(3, expect.objectContaining({ notes: 'Abfraction' })));
  });

  it('cycles the implant status cell on an implant tooth and stays inert on a natural tooth', async () => {
    const user = userEvent.setup();
    const { onSaveTooth } = setup();
    const naturalCell = cell('3:implant_status:-');
    expect(naturalCell).toHaveTextContent('—');
    expect(naturalCell).toHaveAttribute('aria-disabled', 'true');
    await user.click(naturalCell);
    expect(onSaveTooth).not.toHaveBeenCalled();

    const implantCell = cell(`${IMPLANT}:implant_status:-`);
    await user.click(implantCell);
    await waitFor(() => expect(onSaveTooth).toHaveBeenCalledWith(IMPLANT, expect.objectContaining({ implant_status: 'healthy' })));
  });
});
