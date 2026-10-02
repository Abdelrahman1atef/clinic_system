import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ConditionDialog from '../../../components/dental/ConditionDialog';
import * as dentalApi from '../../../api/dental';
import { ApiError } from '../../../api/client';
import { conditionFor, toothFor } from './fixtures';

vi.mock('../../../api/dental');

const molar = toothFor(14);
const zone = (surface: string) => document.querySelector(`[data-surface="${surface}"]`) as SVGPolygonElement;
const combo = (name: string) => screen.getByRole('combobox', { name }) as HTMLSelectElement;
const optionValues = (name: string) => Array.from(combo(name).options).map((o) => o.value);
const pickType = (user: ReturnType<typeof userEvent.setup>, type: string) => user.selectOptions(combo('Condition'), type);
const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Save' }));

/** 021 US5 (FR-033–FR-036, contracts/ui.md §7): the condition dialog records the detail its type allows. */
describe('<ConditionDialog> detail (021 US5)', () => {
  beforeEach(() => {
    vi.mocked(dentalApi.addCondition).mockReset().mockResolvedValue({ ...conditionFor({}), warnings: [] });
    vi.mocked(dentalApi.updateCondition).mockReset().mockResolvedValue({ ...conditionFor({}), warnings: [] });
    vi.mocked(dentalApi.addConditionsBulk).mockReset().mockResolvedValue(Object.assign([conditionFor({})], { warnings: [] }));
  });

  it('offers the pulp state of a pulpitis and saves it (scenario 3)', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={molar} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.queryByRole('combobox', { name: 'Pulp state' })).toBeNull();
    await pickType(user, 'pulpitis');
    expect(optionValues('Pulp state')).toEqual(['', 'reversible', 'irreversible']);
    expect(screen.getByRole('option', { name: 'Irreversible' })).toBeInTheDocument();
    await user.selectOptions(combo('Pulp state'), 'irreversible');
    await save(user);
    await waitFor(() => expect(dentalApi.addCondition).toHaveBeenCalledWith('t14', expect.objectContaining({ condition: 'pulpitis', detail: 'irreversible' })));
  });

  it('offers the apical state and the lesion type of a periapical lesion', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={molar} onClose={() => {}} onSaved={() => {}} />);
    await pickType(user, 'periapical_lesion');
    expect(optionValues('Apical state')).toEqual(['', 'symptomatic_apical_periodontitis', 'asymptomatic_apical_periodontitis', 'condensing_osteitis']);
    expect(optionValues('Lesion type')).toEqual(['', 'granuloma', 'cyst', 'abscess']);
    await user.selectOptions(combo('Apical state'), 'symptomatic_apical_periodontitis');
    await user.selectOptions(combo('Lesion type'), 'cyst');
    await save(user);
    await waitFor(() =>
      expect(dentalApi.addCondition).toHaveBeenCalledWith('t14', expect.objectContaining({ detail: 'symptomatic_apical_periodontitis', lesion_type: 'cyst' })),
    );
  });

  it('labels each type\'s detail: abscess, resorption, discoloration cause, root-caries activity', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={molar} onClose={() => {}} onSaved={() => {}} />);
    await pickType(user, 'abscess');
    expect(optionValues('Abscess type')).toEqual(['', 'acute_apical', 'chronic_apical']);
    expect(screen.queryByRole('combobox', { name: 'Lesion type' })).toBeNull();
    await pickType(user, 'resorption');
    expect(optionValues('Resorption type')).toEqual(['', 'internal', 'external_cervical']);
    await pickType(user, 'discoloration');
    expect(optionValues('Cause')).toEqual(['', 'tetracycline', 'fluorosis', 'non_vital', 'extrinsic', 'other_cause']);
    await pickType(user, 'root_caries');
    expect(optionValues('Activity')).toEqual(['', 'active', 'arrested', 'active_cavitated']);
  });

  it('shows no detail controls for a type without detail', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={molar} onClose={() => {}} onSaved={() => {}} />);
    await pickType(user, 'fracture');
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByTestId('caries-surface-detail')).toBeNull();
  });

  it('gives caries one ICDAS / depth row per chosen surface, and the secondary / under-crown flags (FR-034, scenario 1)', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={molar} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.getByText('Choose surfaces on the drawing to record ICDAS and depth per surface.')).toBeInTheDocument();
    await user.click(zone('O'));
    await user.click(zone('M'));
    const rows = within(screen.getByTestId('caries-surface-detail'));
    // Rows follow the M O D B L I order of the surfaces, whatever order they were picked in.
    expect(rows.getAllByRole('combobox').map((el) => el.getAttribute('aria-label'))).toEqual([
      'ICDAS — Mesial', 'Radiographic depth — Mesial', 'ICDAS — Occlusal', 'Radiographic depth — Occlusal',
    ]);
    expect(optionValues('ICDAS — Mesial')).toEqual(['', '0', '1', '2', '3', '4', '5', '6']);
    expect(optionValues('Radiographic depth — Occlusal')).toEqual(['', 'E1', 'E2', 'D1', 'D2', 'D3']);
    await user.selectOptions(combo('ICDAS — Mesial'), '2');
    await user.selectOptions(combo('ICDAS — Occlusal'), '5');
    await user.selectOptions(combo('Radiographic depth — Occlusal'), 'D2');
    await user.click(screen.getByRole('checkbox', { name: 'Secondary (at a restoration)' }));
    await save(user);
    await waitFor(() =>
      expect(dentalApi.addCondition).toHaveBeenCalledWith('t14', {
        condition: 'caries', severity: 'mild', surfaces: ['M', 'O'], description: undefined, encounter_id: undefined,
        surface_details: { M: { icdas: 2 }, O: { icdas: 5, radiographic_depth: 'D2' } }, secondary: true,
      }),
    );
  });

  it('drops the values of a surface that is unticked', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={molar} onClose={() => {}} onSaved={() => {}} />);
    await user.click(zone('M'));
    await user.click(zone('O'));
    await user.selectOptions(combo('ICDAS — Mesial'), '3');
    await user.selectOptions(combo('ICDAS — Occlusal'), '1');
    await user.click(zone('M'));
    expect(screen.queryByRole('combobox', { name: 'ICDAS — Mesial' })).toBeNull();
    await save(user);
    await waitFor(() => expect(dentalApi.addCondition).toHaveBeenCalledWith('t14', expect.objectContaining({ surfaces: ['O'], surface_details: { O: { icdas: 1 } } })));
  });

  it('sends no detail of the type picked before', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={molar} onClose={() => {}} onSaved={() => {}} />);
    await pickType(user, 'pulpitis');
    await user.selectOptions(combo('Pulp state'), 'reversible');
    await pickType(user, 'fracture');
    await save(user);
    await waitFor(() => expect(dentalApi.addCondition).toHaveBeenCalled());
    expect(vi.mocked(dentalApi.addCondition).mock.calls[0][1]).not.toHaveProperty('detail');
  });

  it('edits the detail of a recorded condition, starting from what is stored', async () => {
    const user = userEvent.setup();
    const pulpitis = conditionFor({ id: 'c7', condition: 'pulpitis', detail: 'reversible', surfaces: [] });
    render(<ConditionDialog open tooth={{ ...molar, conditions: [pulpitis] }} condition={pulpitis} onClose={() => {}} onSaved={() => {}} />);
    expect(combo('Pulp state').value).toBe('reversible');
    await user.selectOptions(combo('Pulp state'), 'irreversible');
    await save(user);
    await waitFor(() => expect(dentalApi.updateCondition).toHaveBeenCalledWith('c7', expect.objectContaining({ detail: 'irreversible' })));
  });

  it('opens a caries recorded before 021 with empty rows and can add detail to it (FR-036)', async () => {
    const user = userEvent.setup();
    const legacy = conditionFor({ id: 'c8', condition: 'caries', surfaces: ['M', 'O'] });
    render(<ConditionDialog open tooth={{ ...molar, conditions: [legacy] }} condition={legacy} onClose={() => {}} onSaved={() => {}} />);
    expect(combo('ICDAS — Mesial').value).toBe('');
    expect(screen.getByRole('checkbox', { name: 'Under a crown' })).not.toBeChecked();
    await user.selectOptions(combo('Radiographic depth — Mesial'), 'E1');
    await user.click(screen.getByRole('checkbox', { name: 'Under a crown' }));
    await save(user);
    await waitFor(() =>
      expect(dentalApi.updateCondition).toHaveBeenCalledWith('c8', {
        surfaces: ['M', 'O'], severity: 'moderate', description: null,
        surface_details: { M: { radiographic_depth: 'E1' } }, secondary: false, under_crown: true,
      }),
    );
  });

  it('keeps the stored per-surface values of a caries when editing', () => {
    const caries = conditionFor({ id: 'c9', surfaces: ['O'], surface_details: { O: { icdas: 5, radiographic_depth: 'D2' } }, secondary: true });
    render(<ConditionDialog open tooth={{ ...molar, conditions: [caries] }} condition={caries} onClose={() => {}} onSaved={() => {}} />);
    expect(combo('ICDAS — Occlusal').value).toBe('5');
    expect(combo('Radiographic depth — Occlusal').value).toBe('D2');
    expect(screen.getByRole('checkbox', { name: 'Secondary (at a restoration)' })).toBeChecked();
  });

  it('bulk mode offers the detail only', async () => {
    const user = userEvent.setup();
    const other = toothFor(15);
    render(<ConditionDialog open bulk={{ chartId: 'chart1', teeth: [molar, other] }} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    await pickType(user, 'periapical_lesion');
    expect(screen.getByRole('combobox', { name: 'Apical state' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Lesion type' })).toBeNull();
    await user.selectOptions(combo('Apical state'), 'condensing_osteitis');
    await save(user);
    await waitFor(() =>
      expect(dentalApi.addConditionsBulk).toHaveBeenCalledWith('chart1', expect.objectContaining({ condition: 'periapical_lesion', detail: 'condensing_osteitis' })),
    );
  });

  it('passes the save\'s warnings on, and shows a refused per-surface value on its control', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    vi.mocked(dentalApi.addCondition).mockResolvedValueOnce({ ...conditionFor({}), warnings: ['dental.warn_work_on_missing'] });
    const { unmount } = render(<ConditionDialog open tooth={molar} onClose={() => {}} onSaved={onSaved} />);
    await save(user);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved.mock.calls[0][0].warnings).toEqual(['dental.warn_work_on_missing']);
    unmount();

    vi.mocked(dentalApi.addCondition).mockRejectedValueOnce(
      new ApiError(422, 'ICDAS is a whole number from 0 to 6', { 'surface_details.O.icdas': 'ICDAS is a whole number from 0 to 6' }),
    );
    render(<ConditionDialog open tooth={molar} onClose={() => {}} onSaved={() => {}} />);
    await user.click(zone('O'));
    await user.selectOptions(combo('ICDAS — Occlusal'), '6');
    await save(user);
    await waitFor(() => expect(combo('ICDAS — Occlusal')).toHaveAttribute('aria-invalid', 'true'));
  });
});

/** 021 US7 (FR-045, MVP v1.16 §10 rule 16): the peri-implant conditions are offered on implants only. */
describe('<ConditionDialog> peri-implant conditions (021 US7)', () => {
  const PERI = ['peri_implant_mucositis', 'peri_implantitis'];
  const implant = toothFor(30, { status: 'implant' });

  beforeEach(() => {
    vi.mocked(dentalApi.addCondition).mockReset().mockResolvedValue({ ...conditionFor({}), warnings: [] });
    vi.mocked(dentalApi.addConditionsBulk).mockReset().mockResolvedValue(Object.assign([conditionFor({})], { warnings: [] }));
  });

  it('offers them on an implant and records peri-implantitis with its severity', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={implant} onClose={() => {}} onSaved={() => {}} />);
    expect(optionValues('Condition')).toEqual(expect.arrayContaining(PERI));
    await pickType(user, 'peri_implantitis');
    await user.click(screen.getByRole('radio', { name: 'Moderate' }));
    await save(user);
    await waitFor(() => expect(dentalApi.addCondition).toHaveBeenCalledWith('t30', expect.objectContaining({ condition: 'peri_implantitis', severity: 'moderate' })));
  });

  it('leaves them out for a natural tooth, and for a selection that is not all implants', () => {
    const { unmount } = render(<ConditionDialog open tooth={molar} onClose={() => {}} onSaved={() => {}} />);
    for (const type of PERI) expect(optionValues('Condition')).not.toContain(type);
    unmount();

    const mixed = render(<ConditionDialog open bulk={{ chartId: 'chart1', teeth: [implant, molar] }} onClose={() => {}} onSaved={() => {}} />);
    for (const type of PERI) expect(optionValues('Condition')).not.toContain(type);
    mixed.unmount();

    render(<ConditionDialog open bulk={{ chartId: 'chart1', teeth: [implant, toothFor(19, { status: 'implant' })] }} onClose={() => {}} onSaved={() => {}} />);
    expect(optionValues('Condition')).toEqual(expect.arrayContaining(PERI));
  });

  it('keeps the type of an edited peri-implant condition', () => {
    const condition = conditionFor({ id: 'p1', condition: 'peri_implant_mucositis', tooth_record_id: 't3' });
    render(<ConditionDialog open tooth={toothFor(3)} condition={condition} onClose={() => {}} onSaved={() => {}} />);
    expect(combo('Condition').value).toBe('peri_implant_mucositis');
  });
});
