import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VisitSummaryCard, type VisitSummaryCardProps } from '../../../components/encounters/VisitSummaryCard';
import { summaryWarnings } from '../../../components/encounters/summaryWarnings';
import { localToday, addDays } from '../../../utils/date';
import type { Diagnosis, EncounterDetail, Procedure } from '../../../api/encounters';
import { intake, partialIntake } from '../intake/fixtures';

const procedure = (over: Partial<Procedure> = {}): Procedure =>
  ({
    id: 'pr1', encounter_id: 'e1', name: 'Filling', tooth_number: 14, quantity: 1, unit_price: '100.00', discount: '0.00', total_price: '100.00',
    status: 'completed', treatment_plan_id: null, planned_procedure_id: null, ...over,
  }) as Procedure;

const finding = (over: Partial<Diagnosis> = {}): Diagnosis => ({ id: 'd1', kind: 'diagnosis', name: 'Pulpitis', ...over }) as Diagnosis;

const encounter = (over: Partial<EncounterDetail> = {}): EncounterDetail =>
  ({
    id: 'e1', status: 'in_progress', chief_complaint: 'Toothache', clinical_notes: null, follow_up_needed: false, follow_up_date: null,
    diagnoses: [], procedures: [], ...over,
  }) as EncounterDetail;

const baseProps = (over: Partial<VisitSummaryCardProps> = {}): VisitSummaryCardProps => ({
  encounter: encounter(),
  findings: [finding()],
  teeth: [],
  plans: [],
  documents: [],
  notesDirty: false,
  followUp: { follow_up_needed: false, follow_up_date: '' },
  upcomingAppointments: [],
  followUpCard: <div>FOLLOW-UP-CARD</div>,
  canComplete: true,
  onComplete: vi.fn(),
  onGoTo: vi.fn(),
  ...over,
});

const warningsOf = () => (screen.queryByTestId('summary-warnings') ? within(screen.getByTestId('summary-warnings')).queryAllByRole('listitem').map((li) => li.textContent ?? '') : []);

describe('<VisitSummaryCard> (018 US3)', () => {
  it('recaps the complaint, findings by kind, conditions added in this visit, procedures with the total, plans, documents and the follow-up', () => {
    const tooth = { tooth_number: 14, universal_label: '14', fdi: 24, conditions: [{ id: 'c1', condition: 'caries', encounter_id: 'e1' }, { id: 'c2', condition: 'fracture', encounter_id: 'other' }] };
    render(
      <VisitSummaryCard
        {...baseProps({
          encounter: encounter({ procedures: [procedure(), procedure({ id: 'pr2', name: 'Scaling', tooth_number: null, total_price: '50.00' }), procedure({ id: 'pr3', name: 'Voided', status: 'cancelled' })] }),
          findings: [finding(), finding({ id: 'd2', kind: 'symptom', name: 'Pain' })],
          teeth: [tooth as never],
          plans: [{ id: 'tp1', plan_number: 'TP-00001', title: 'Full mouth', encounter_id: 'e1' } as never, { id: 'tp2', plan_number: 'TP-00002', title: 'Elsewhere', encounter_id: null } as never],
          documents: [{ id: 'doc1', title: 'Panorama', file_name: 'p.jpg' } as never],
        })}
      />,
    );
    expect(screen.getByText('Toothache')).toBeInTheDocument();
    expect(screen.getByText('Pulpitis')).toBeInTheDocument();
    expect(screen.getByText('Pain')).toBeInTheDocument();
    expect(screen.getByText(/Caries/)).toBeInTheDocument();
    expect(screen.queryByText(/Fracture/)).toBeNull();
    expect(screen.getByText('Filling', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Scaling', { exact: false })).toBeInTheDocument();
    expect(screen.queryByText('Voided', { exact: false })).toBeNull();
    expect(screen.getByText('SAR 150.00')).toBeInTheDocument();
    expect(screen.getByText(/TP-00001/)).toBeInTheDocument();
    expect(screen.queryByText(/TP-00002/)).toBeNull();
    expect(screen.getByText('Panorama')).toBeInTheDocument();
    expect(screen.getByText('FOLLOW-UP-CARD')).toBeInTheDocument();
  });

  // Smoke walk 1: the rows mixed "Not recorded" and "None" — one wording, the ui contract's *None* (021 ui §5, MVP §9).
  it('says "None" for every empty row (one wording) and Go to step calls onGoTo', async () => {
    const onGoTo = vi.fn();
    render(<VisitSummaryCard {...baseProps({ encounter: encounter({ chief_complaint: null }), findings: [], intake: null, perioExams: [], onGoTo })} />);
    // Complaint, intake, findings, conditions, procedures, plans, periodontal exams, documents.
    expect(screen.getAllByText('None')).toHaveLength(8);
    expect(screen.queryByText('Not recorded')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Go to step: Procedures/ }));
    expect(onGoTo).toHaveBeenCalledWith('procedures');
    // 051 (MVP v1.49 §9 rule 16): the findings row goes to the one *Diagnosis* section.
    await userEvent.click(screen.getByRole('button', { name: /Go to step: Clinical findings|Go to step: Findings/ }));
    expect(onGoTo).toHaveBeenCalledWith('diagnosis');
  });

  it('shows each soft warning for its condition and drops it once fixed', () => {
    const empty = baseProps({ encounter: encounter({ chief_complaint: null }), findings: [], notesDirty: true, followUp: { follow_up_needed: true, follow_up_date: '' } });
    const { rerender } = render(<VisitSummaryCard {...empty} />);
    expect(warningsOf().join('|')).toMatch(/No chief complaint or notes recorded/);
    expect(warningsOf().join('|')).toMatch(/No diagnosis recorded/);
    expect(warningsOf().join('|')).toMatch(/No procedure recorded/);
    expect(warningsOf().join('|')).toMatch(/Unsaved notes will be saved/);
    expect(warningsOf().join('|')).toMatch(/Follow-up is needed but has no date/);

    rerender(<VisitSummaryCard {...baseProps({ encounter: encounter({ procedures: [procedure()] }) })} />);
    expect(warningsOf()).toEqual([]);
  });

  it('warns "follow-up not booked" from the patient\'s upcoming appointments', () => {
    const date = addDays(localToday(), 14);
    const followUp = { follow_up_needed: true, follow_up_date: date };
    const withProc = encounter({ procedures: [procedure()] });
    const { rerender } = render(<VisitSummaryCard {...baseProps({ encounter: withProc, followUp, upcomingAppointments: [] })} />);
    expect(warningsOf().join('|')).toMatch(/no appointment is booked/);

    rerender(<VisitSummaryCard {...baseProps({ encounter: withProc, followUp, upcomingAppointments: [{ id: 'a1', date, start_time: '09:00', end_time: '09:30', type: 'follow_up', status: 'scheduled' }] })} />);
    expect(warningsOf()).toEqual([]);

    // Not loaded (or not allowed to read): no guess.
    rerender(<VisitSummaryCard {...baseProps({ encounter: withProc, followUp, upcomingAppointments: null })} />);
    expect(warningsOf()).toEqual([]);
  });

  it('has no warnings on a completed visit, and Close visit only when allowed (051: Complete visit renamed)', async () => {
    const onComplete = vi.fn();
    const { rerender } = render(<VisitSummaryCard {...baseProps({ encounter: encounter({ status: 'completed' }), findings: [], canComplete: false })} />);
    expect(screen.queryByTestId('summary-warnings')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close visit' })).toBeNull();

    rerender(<VisitSummaryCard {...baseProps({ canComplete: true, onComplete })} />);
    expect(screen.queryByRole('button', { name: 'Complete visit' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Close visit' }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});

/** 020 US2 (FR-011, contracts/ui.md §5): the intake is a summary row, never a warning. */
describe('<VisitSummaryCard> intake row (020)', () => {
  const row = () => screen.getByRole('button', { name: 'Go to step: Intake' }).parentElement as HTMLElement;

  it('shows the recorded values in one line, directly under the complaint row', () => {
    render(<VisitSummaryCard {...baseProps({ intake: intake() })} />);
    expect(row()).toHaveTextContent('BP 120/80 · Pulse 72 · RR 16 · Temp 36.8 °C · SpO₂ 98% · Glucose 110 mg/dL · Weight 74.5 kg · Height 172 cm · BMI 25.2');
    const goTo = screen.getAllByRole('button', { name: /^Go to step: / }).map((b) => b.getAttribute('aria-label'));
    expect(goTo.indexOf('Go to step: Intake')).toBe(1);
  });

  it('says "None" without an intake (like every empty row) and raises no warning for it', () => {
    render(<VisitSummaryCard {...baseProps({ encounter: encounter({ procedures: [procedure()] }), intake: null })} />);
    expect(row()).toHaveTextContent('None');
    expect(warningsOf()).toEqual([]);
  });

  it('shows the note of an intake that has no values', () => {
    render(<VisitSummaryCard {...baseProps({ intake: partialIntake({ notes: 'Patient refused the readings' }) })} />);
    expect(row()).toHaveTextContent('Patient refused the readings');
    expect(row()).not.toHaveTextContent('None');
  });

  it('Go to step on the intake row goes to Diagnosis (051, MVP v1.49 §9 rule 16)', async () => {
    const onGoTo = vi.fn();
    render(<VisitSummaryCard {...baseProps({ intake: intake(), onGoTo })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Go to step: Intake' }));
    expect(onGoTo).toHaveBeenCalledWith('diagnosis');
  });
});

describe('summaryWarnings', () => {
  it('returns nothing unless the visit is in progress', () => {
    expect(summaryWarnings({ encounter: encounter({ status: 'cancelled' }), findings: [], notesDirty: true, followUp: { follow_up_needed: true, follow_up_date: '' }, upcomingAppointments: [] })).toEqual([]);
  });

  it('ignores appointments that are past or not scheduled/confirmed', () => {
    const date = localToday();
    const input = { encounter: encounter({ procedures: [procedure()] }), findings: [finding()], notesDirty: false, followUp: { follow_up_needed: true, follow_up_date: date } };
    expect(summaryWarnings({ ...input, upcomingAppointments: [{ date: addDays(date, -1), status: 'scheduled' }, { date, status: 'cancelled' }] })).toEqual(['follow_up_not_booked']);
    expect(summaryWarnings({ ...input, upcomingAppointments: [{ date, status: 'confirmed' }] })).toEqual([]);
  });
});
