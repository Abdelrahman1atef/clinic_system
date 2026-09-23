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
    await user.selectOptions(screen.getByLabelText('Severity'), 'severe');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(dentalApi.updateCondition).toHaveBeenCalledWith('c1', { surfaces: ['D'], severity: 'severe', description: 'Cusp chipped' }));
    expect(dentalApi.addCondition).not.toHaveBeenCalled();
  });
});
