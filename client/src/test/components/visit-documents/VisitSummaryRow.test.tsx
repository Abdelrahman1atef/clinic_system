import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VisitSummaryCard, type VisitSummaryCardProps } from '../../../components/encounters/VisitSummaryCard';
import type { EncounterDetail } from '../../../api/encounters';

const baseProps = (over: Partial<VisitSummaryCardProps> = {}): VisitSummaryCardProps => ({
  encounter: { id: 'e1', status: 'completed', chief_complaint: 'Toothache', clinical_notes: null, follow_up_needed: false, follow_up_date: null, diagnoses: [], procedures: [] } as unknown as EncounterDetail,
  findings: [],
  teeth: [],
  plans: [],
  documents: [],
  notesDirty: false,
  followUp: { follow_up_needed: false, follow_up_date: '' },
  upcomingAppointments: [],
  followUpCard: <div>FOLLOW-UP-CARD</div>,
  canComplete: false,
  onComplete: vi.fn(),
  onGoTo: vi.fn(),
  ...over,
});

/** v1.63.14 (MVP §29 VD12): the visit summary lists the visit's issued medical reports in a row that opens their dialog. */
describe('<VisitSummaryCard> medical reports row', () => {
  it('lists each issued report by number and opens the dialog from the number or the row button', async () => {
    const onOpen = vi.fn();
    render(<VisitSummaryCard {...baseProps({ visitDocuments: [{ id: 'd1', number: 'MR-2026-00001', status: 'issued' }, { id: 'd2', number: 'MR-2026-00002', status: 'issued' }], onOpenVisitDocuments: onOpen })} />);
    const list = screen.getByTestId('summary-visit-documents');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['MR-2026-00001 · Issued', 'MR-2026-00002 · Issued']);
    await userEvent.click(within(list).getByRole('button', { name: 'MR-2026-00002' }));
    await userEvent.click(screen.getByRole('button', { name: 'Open: Medical reports' }));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('says None when the visit has no report, and shows no row at all without Visit Documents Read', () => {
    const { rerender } = render(<VisitSummaryCard {...baseProps({ visitDocuments: [], onOpenVisitDocuments: vi.fn() })} />);
    expect(screen.getByText('Medical reports')).toBeInTheDocument();
    expect(screen.queryByTestId('summary-visit-documents')).toBeNull();
    rerender(<VisitSummaryCard {...baseProps()} />);
    expect(screen.queryByText('Medical reports')).toBeNull();
  });
});
