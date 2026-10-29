import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChildDoseHint } from '../../../components/prescriptions/ChildDoseHint';
import { lineOfDrug } from '../../../components/prescriptions/lines';
import { switchLanguage } from '../../setup';
import { adultDosing, amoxicillin, amoxicillinSuspension, childDosing } from './fixtures';

/** 053 phase 1b (MVP v1.51 §28 RX14, SC-005): the child-dose hint on a line dosed by weight. */
describe('<ChildDoseHint>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('shows the weight, the dose it gives and Use weight dose — which writes the dose, unit and mg/kg on the line', async () => {
    const onApply = vi.fn();
    // A line still at the catalogue's 5 mL (picked before the weight was recorded).
    const line = lineOfDrug(amoxicillinSuspension, adultDosing);
    render(<ChildDoseHint line={line} dosing={childDosing()} onApply={onApply} />);
    const hint = screen.getByTestId('child-dose-hint');
    expect(hint).toHaveAttribute('data-state', 'weight');
    expect(hint).toHaveTextContent('Weight 20 kg');
    expect(hint).toHaveTextContent('600 mg = 12 mL a dose');
    expect(screen.getByLabelText(/mg per kg a dose/)).toHaveValue(30);
    await userEvent.click(screen.getByRole('button', { name: 'Use weight dose' }));
    expect(onApply).toHaveBeenCalledWith({ dose: '12', dose_unit: 'ml', mg_per_kg: '30' });
  });

  it('hides Use weight dose once the line holds the weight dose', () => {
    render(<ChildDoseHint line={lineOfDrug(amoxicillinSuspension, childDosing())} dosing={childDosing()} onApply={vi.fn()} />);
    expect(screen.getByTestId('child-dose-hint')).toHaveTextContent('12 mL');
    expect(screen.queryByRole('button', { name: 'Use weight dose' })).not.toBeInTheDocument();
  });

  it('says the cap when the weight dose passes the single maximum', () => {
    const heavy = childDosing({ weight_kg: 50 });
    render(<ChildDoseHint line={lineOfDrug(amoxicillinSuspension, adultDosing)} dosing={heavy} onApply={vi.fn()} />);
    expect(screen.getByTestId('child-dose-hint')).toHaveTextContent('capped at the child maximum');
  });

  it('asks for a weight when there is none of the last 30 days, with Record the weight', async () => {
    const onRecordWeight = vi.fn();
    const line = lineOfDrug(amoxicillinSuspension, adultDosing);
    const { rerender } = render(
      <ChildDoseHint line={line} dosing={childDosing({ weight_kg: null, weight_on: null, weight_age_days: null, weight_fresh: false })} onApply={vi.fn()} onRecordWeight={onRecordWeight} />,
    );
    expect(screen.getByTestId('child-dose-hint')).toHaveAttribute('data-state', 'no-weight');
    expect(screen.getByText('Child: no weight in the last 30 days')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Record weight' }));
    expect(onRecordWeight).toHaveBeenCalled();

    rerender(<ChildDoseHint line={line} dosing={childDosing({ weight_age_days: 45, weight_fresh: false })} onApply={vi.fn()} onRecordWeight={onRecordWeight} />);
    expect(screen.getByText('Child: the last weight is 45 days old')).toBeInTheDocument();
  });

  it('shows nothing for an adult or a drug not dosed by weight', () => {
    const { container, rerender } = render(<ChildDoseHint line={lineOfDrug(amoxicillinSuspension, adultDosing)} dosing={adultDosing} onApply={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<ChildDoseHint line={lineOfDrug(amoxicillin, childDosing())} dosing={childDosing()} onApply={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
