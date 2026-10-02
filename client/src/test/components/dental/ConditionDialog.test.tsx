import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ConditionDialog from '../../../components/dental/ConditionDialog';
import * as dentalApi from '../../../api/dental';
import { surfacesFor } from '../../../components/dental/teeth';

vi.mock('../../../api/dental');

const tooth: dentalApi.Tooth = {
  id: 't14',
  dental_chart_id: 'chart1',
  tooth_number: 14,
  status: 'present',
  notes: null,
  dentition: 'permanent',
  type: 'molar',
  universal_label: '14',
  fdi: 26,
  valid_surfaces: surfacesFor(14),
  conditions: [],
  procedures: [],
  procedure_count: 0,
};

const existing: dentalApi.ToothCondition = {
  id: 'c1',
  tooth_record_id: 't14',
  encounter_id: null,
  condition: 'fracture',
  surfaces: ['M', 'O'],
  severity: 'mild',
  description: 'Cusp chipped',
  status: 'active',
  diagnosed_at: '2026-09-23T10:00:00.000Z',
  resolved_at: null,
  encounter: null,
};

const zone = (surface: string) => document.querySelector(`[data-surface="${surface}"]`) as SVGPolygonElement;

describe('<ConditionDialog>', () => {
  beforeEach(() => {
    vi.mocked(dentalApi.addCondition).mockReset().mockResolvedValue(existing);
    vi.mocked(dentalApi.updateCondition).mockReset().mockResolvedValue(existing);
  });

  it('adds a condition with the surfaces picked on the tooth drawing', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<ConditionDialog open tooth={tooth} encounterId="e1" onClose={() => {}} onSaved={onSaved} />);
    await user.click(zone('M'));
    await user.click(zone('O'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(dentalApi.addCondition).toHaveBeenCalledWith('t14', { condition: 'caries', severity: 'mild', surfaces: ['M', 'O'], description: undefined, encounter_id: 'e1' }),
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it('lists the 17 condition types of MVP spec v1.2 (FR-031) and the three failed restorations of v1.16 (021 US6)', () => {
    render(<ConditionDialog open tooth={tooth} onClose={() => {}} onSaved={() => {}} />);
    const options = Array.from((screen.getByRole('combobox', { name: 'Condition' }) as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toHaveLength(20);
    expect(options).toEqual(expect.arrayContaining(['crown_margin_leakage', 'filling_defect', 'open_contact']));
    expect(options).not.toContain('peri_implantitis');
    expect(options).toEqual(expect.arrayContaining(['pulpitis', 'pulp_necrosis', 'periapical_lesion', 'root_caries', 'attrition', 'abrasion', 'abfraction', 'calculus', 'discoloration', 'resorption', 'retained_root']));
    expect(screen.getByRole('option', { name: 'Abfraction' })).toBeInTheDocument();
  });

  it('bulk mode posts one whole-tooth condition for every tooth and shows no surface picker (FR-029/FR-030)', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    vi.mocked(dentalApi.addConditionsBulk).mockReset().mockResolvedValue([existing, existing]);
    const other = { ...tooth, id: 't15', tooth_number: 15, universal_label: '15', fdi: 27 };
    render(<ConditionDialog open bulk={{ chartId: 'chart1', teeth: [tooth, other] }} encounterId="e1" onClose={() => {}} onSaved={onSaved} />);

    expect(screen.getByText('Add condition to 2 teeth')).toBeInTheDocument();
    expect(document.querySelector('[data-surface]')).toBeNull();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Condition' }), 'calculus');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(dentalApi.addConditionsBulk).toHaveBeenCalledWith('chart1', { tooth_ids: ['t14', 't15'], condition: 'calculus', severity: 'mild', description: undefined, encounter_id: 'e1' }),
    );
    expect(dentalApi.addCondition).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith([existing, existing]);
  });

  it('records the whole tooth when no surface is picked', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={tooth} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.getByRole('button', { name: 'Whole tooth' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dentalApi.addCondition).toHaveBeenCalledWith('t14', expect.objectContaining({ surfaces: [] })));
  });

  it('edits surfaces, severity and description of an existing condition', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={{ ...tooth, conditions: [existing] }} condition={existing} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.getByText('Edit condition')).toBeInTheDocument();
    expect(screen.getByLabelText('Condition')).toBeDisabled();
    expect(zone('M')).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelectorAll('[data-existing]')).toHaveLength(0);

    await user.click(zone('M'));
    await user.click(zone('O'));
    await user.click(zone('D'));
    await user.click(screen.getByRole('radio', { name: 'Severe' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(dentalApi.updateCondition).toHaveBeenCalledWith('c1', { surfaces: ['D'], severity: 'severe', description: 'Cusp chipped' }));
    expect(dentalApi.addCondition).not.toHaveBeenCalled();
  });

  it('picks severity in one click: three buttons, Mild preset (014 S010-1)', () => {
    render(<ConditionDialog open tooth={tooth} onClose={() => {}} onSaved={() => {}} />);
    const group = screen.getByRole('radiogroup', { name: 'Severity' });
    expect(Array.from(group.querySelectorAll('[role="radio"]')).map((r) => r.textContent)).toEqual(['Mild', 'Moderate', 'Severe']);
    expect(screen.getByRole('radio', { name: 'Mild' })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('<ConditionDialog> initialSurfaces (016 R11)', () => {
  it('starts a single-tooth add with the given surface ticked, and it can be unticked', async () => {
    const user = userEvent.setup();
    render(<ConditionDialog open tooth={tooth} initialSurfaces={['D']} onClose={() => {}} onSaved={() => {}} />);
    expect(zone('D')).toHaveAttribute('aria-pressed', 'true');
    expect(zone('M')).toHaveAttribute('aria-pressed', 'false');
    await user.click(zone('D'));
    expect(zone('D')).toHaveAttribute('aria-pressed', 'false');
  });

  it('is ignored when editing and in bulk mode', () => {
    const { unmount } = render(<ConditionDialog open tooth={tooth} condition={existing} initialSurfaces={['D']} onClose={() => {}} onSaved={() => {}} />);
    expect(zone('D')).toHaveAttribute('aria-pressed', 'false');
    expect(zone('M')).toHaveAttribute('aria-pressed', 'true');
    unmount();
    render(<ConditionDialog open bulk={{ chartId: 'chart1', teeth: [tooth] }} initialSurfaces={['D']} onClose={() => {}} onSaved={() => {}} />);
    expect(document.querySelector('[data-surface="D"]')).toBeNull();
  });
});
