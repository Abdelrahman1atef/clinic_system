import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ToothPickerPanel, { type ToothPickerPanelProps } from '../../../components/dental/picker/ToothPickerPanel';
import * as dentalApi from '../../../api/dental';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { adultTeeth } from './fixtures';

vi.mock('../../../api/dental');

const reader = { ...adminUser, permissions: [...adminUser.permissions, 'dental_chart:read'], preferences: { tooth_label_mode: 'fdi' } as Record<string, unknown> };
const noChartAccess = { ...adminUser, roles: ['receptionist'], permissions: ['patients:read'] };

const setup = (props: Partial<ToothPickerPanelProps> = {}, user = reader) => {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  renderPage(<ToothPickerPanel mode="single" value={[]} patientId="p1" onConfirm={onConfirm} onCancel={onCancel} teeth={adultTeeth()} {...props} />, { user });
  return { onConfirm, onCancel };
};
const tooth = (n: number) => document.querySelector(`g[data-tooth-number="${n}"]`) as SVGGElement;
const pressed = () => Array.from(document.querySelectorAll('g[data-tooth-number][aria-pressed="true"]')).map((g) => Number(g.getAttribute('data-tooth-number'))).sort((a, b) => a - b);

/** 016 US3 — FR-017…FR-023, SC-004, SC-008. */
describe('<ToothPickerPanel>', () => {
  beforeEach(() => {
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
  });

  it('returns the stored number at once in one-tooth mode (FR-017)', async () => {
    const { onConfirm } = setup();
    await userEvent.setup().click(tooth(19)); // FDI 36 is stored as Universal 19
    expect(onConfirm).toHaveBeenCalledWith([19]);
  });

  it('toggles without Ctrl, marks preselected teeth and returns the list (several-teeth mode)', async () => {
    const user = userEvent.setup();
    const { onConfirm } = setup({ mode: 'multiple', value: [3] });
    expect(pressed()).toEqual([3]);
    await user.click(tooth(14));
    await user.click(tooth(3));
    expect(pressed()).toEqual([14]);
    await user.click(screen.getByRole('button', { name: 'Use selection' }));
    expect(onConfirm).toHaveBeenCalledWith([14]);
  });

  it('adds a Shift range in reading order — 11 to 14 in FDI', async () => {
    const user = userEvent.setup();
    setup({ mode: 'multiple' });
    await user.click(tooth(8)); // FDI 11
    await user.keyboard('{Shift>}');
    await user.click(tooth(5)); // FDI 14
    await user.keyboard('{/Shift}');
    expect(pressed()).toEqual([5, 6, 7, 8]);
  });

  it('selects a region, clears everything and can confirm an empty list', async () => {
    const user = userEvent.setup();
    const { onConfirm } = setup({ mode: 'multiple', value: [30] });
    await user.click(screen.getByRole('button', { name: 'Upper' }));
    expect(pressed()).toHaveLength(16); // the upper teeth replace the earlier selection, as on the chart
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(pressed()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Use selection' }));
    expect(onConfirm).toHaveBeenCalledWith([]);
  });

  it('keeps a value hidden by the dentition view in the badges and returns it', async () => {
    const user = userEvent.setup();
    const { onConfirm } = setup({ mode: 'multiple', value: [55] });
    await user.click(screen.getByRole('radio', { name: 'Permanent' }));
    expect(tooth(55)).toBeNull();
    const badges = screen.getByTestId('picker-selected');
    expect(within(badges).getByText('55')).toBeInTheDocument();
    await user.click(tooth(3));
    await user.click(screen.getByRole('button', { name: 'Use selection' }));
    expect(onConfirm).toHaveBeenCalledWith([3, 55]);
  });

  it('relabels the badges when the notation changes', async () => {
    const user = userEvent.setup();
    setup({ mode: 'multiple', value: [19] });
    const badges = screen.getByTestId('picker-selected');
    expect(within(badges).getByText('36')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Numbering' }), 'universal');
    expect(within(badges).getByText('19')).toBeInTheDocument();
  });

  it('calls onCancel from Back', async () => {
    const { onCancel } = setup();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('makes no chart request without dental_chart:read and shows a blank dentition — both sets (SC-008, v1.53)', async () => {
    setup({ teeth: undefined }, noChartAccess);
    await waitFor(() => expect(document.querySelectorAll('g[data-tooth-number]')).toHaveLength(52));
    expect(dentalApi.getChart).not.toHaveBeenCalled();
    expect(dentalApi.listTeeth).not.toHaveBeenCalled();
  });

  // Owner decision 2026-10-30 (MVP v1.53 §10): every picker shows the permanent and primary teeth together, whatever the age.
  it('shows both dentitions when there is no chart, for a child as for an adult; never creates a chart', async () => {
    vi.mocked(dentalApi.getChart).mockResolvedValue(null);
    setup({ teeth: undefined, patientDateOfBirth: '2021-01-01' });
    await waitFor(() => expect(document.querySelectorAll('g[data-tooth-number]')).toHaveLength(52));
    expect(screen.getByRole('radio', { name: 'Mixed' })).toBeChecked();
    expect(dentalApi.getChart).toHaveBeenCalledTimes(1);
    expect(dentalApi.listTeeth).not.toHaveBeenCalled();
    expect(dentalApi.initChart).not.toHaveBeenCalled();
  });

  it('loads the chart once and makes no request when teeth are passed', async () => {
    vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(adultTeeth());
    setup({ teeth: undefined });
    // The adult chart's 32 teeth and the 20 primary teeth it has no record of.
    await waitFor(() => expect(document.querySelectorAll('g[data-tooth-number]')).toHaveLength(52));
    expect(dentalApi.listTeeth).toHaveBeenCalledWith('chart1');
    vi.mocked(dentalApi.getChart).mockClear();
    setup();
    expect(dentalApi.getChart).not.toHaveBeenCalled();
  });

  it("offers a primary tooth on an adult patient's chart and returns it; Permanent narrows to the chart's 32", async () => {
    const user = userEvent.setup();
    const { onConfirm } = setup();
    expect(document.querySelectorAll('g[data-tooth-number]')).toHaveLength(52);
    await user.click(tooth(55));
    expect(onConfirm).toHaveBeenCalledWith([55]);
    await user.click(screen.getByRole('radio', { name: 'Permanent' }));
    expect(document.querySelectorAll('g[data-tooth-number]')).toHaveLength(32);
  });

  it.each(['basic', 'advanced'] as const)('draws the chart in the user style (%s)', async (style) => {
    setup({}, { ...reader, preferences: { chart_style: style, tooth_label_mode: 'fdi' } } as typeof reader);
    if (style === 'advanced') expect(await screen.findByTestId('anatomical-chart')).toBeInTheDocument();
    else expect(screen.getByTestId('odontogram')).toBeInTheDocument();
  });

  it('selects a Shift range in reading order on the Basic style too (FDI 31 to 34)', async () => {
    const user = userEvent.setup();
    setup({ mode: 'multiple' }, { ...reader, preferences: { chart_style: 'basic', tooth_label_mode: 'fdi' } } as typeof reader);
    await user.click(tooth(24)); // FDI 31
    await user.keyboard('{Shift>}');
    await user.click(tooth(27)); // FDI 34
    await user.keyboard('{/Shift}');
    expect(pressed()).toEqual([24, 25, 26, 27]);
  });
});
