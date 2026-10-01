import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { IntakeValues } from '../../../components/intake/IntakeValues';
import { switchLanguage } from '../../setup';
import { intake, partialIntake } from './fixtures';

/** The text next to a label of the definition list. */
const valueOf = (label: string) => screen.getByText(label).nextElementSibling?.textContent ?? '';

/** contracts/ui.md §2 — the read-only intake values with units and the body-mass index. */
describe('<IntakeValues>', () => {
  it('lists each recorded value with its unit, the pressure as 120/80, the timing mark, the body-mass index and the note', () => {
    render(<IntakeValues intake={intake()} />);
    expect(valueOf('Blood pressure')).toBe('120/80 mmHg');
    expect(screen.getByText('120/80').closest('[dir="ltr"]')).not.toBeNull();
    expect(valueOf('Pulse')).toBe('72 bpm');
    expect(valueOf('Respiratory rate')).toBe('16 breaths/min');
    expect(valueOf('Temperature')).toBe('36.8 °C');
    expect(valueOf('Oxygen saturation')).toBe('98%');
    expect(valueOf('Blood sugar')).toBe('110 mg/dL · Fasting');
    expect(valueOf('Weight')).toBe('74.5 kg');
    expect(valueOf('Height')).toBe('172 cm');
    expect(valueOf('Body-mass index')).toBe('25.2');
    expect(valueOf('Note')).toBe('Calm, no complaints');
  });

  it('says who recorded it, and who updated it only after a change', () => {
    const { rerender } = render(<IntakeValues intake={intake()} />);
    expect(screen.getByText(/^Recorded by Rana Reception, /)).toBeInTheDocument();
    expect(screen.queryByText(/^Updated by/)).toBeNull();

    rerender(<IntakeValues intake={intake({ updated_by: { id: 'u2', name: 'Dina Doctor' }, updated_at: '2026-10-01T09:40:00.000Z' })} />);
    expect(screen.getByText(/^Recorded by Rana Reception, /)).toBeInTheDocument();
    expect(screen.getByText(/^Updated by Dina Doctor, /)).toBeInTheDocument();
  });

  it('does not list values that were not recorded, and says "Not enough data" without a body-mass index', () => {
    render(<IntakeValues intake={partialIntake({ pulse: 64, blood_glucose: 95, glucose_timing: 'random', weight: 80 })} />);
    expect(valueOf('Pulse')).toBe('64 bpm');
    expect(valueOf('Blood sugar')).toBe('95 mg/dL · Random');
    expect(valueOf('Weight')).toBe('80 kg');
    for (const label of ['Blood pressure', 'Respiratory rate', 'Temperature', 'Oxygen saturation', 'Height', 'Note']) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(valueOf('Body-mass index')).toBe('Not enough data');
  });

  it('shows half a blood pressure with a dash for the missing half', () => {
    render(<IntakeValues intake={partialIntake({ systolic: 130 })} />);
    expect(valueOf('Blood pressure')).toBe('130/— mmHg');
  });

  it('formats numbers and labels in Arabic', async () => {
    await switchLanguage('ar');
    render(<IntakeValues intake={intake()} />);
    expect(valueOf('ضغط الدم')).toBe('١٢٠/٨٠ ملم زئبق');
    expect(valueOf('درجة الحرارة')).toBe('٣٦٫٨ °م');
    expect(valueOf('سكر الدم')).toBe('١١٠ ملغ/دل · صائم');
    expect(valueOf('مؤشر كتلة الجسم')).toBe('٢٥٫٢');
  });
});
