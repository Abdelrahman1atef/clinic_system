import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VisitServicesCard } from '../../../components/encounters/VisitServicesCard';
import * as encountersApi from '../../../api/encounters';
import type { VisitBilling, VisitBillingInvoice, VisitConsultation } from '../../../api/invoices';
import { resetPreferences } from '../../../preferences/store';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser, makeApiError } from '../../mocks/api';

vi.mock('../../../api/encounters', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/encounters')>()), updateProcedure: vi.fn(), removeProcedure: vi.fn() }));

const procedure = (id: string, name: string, over: Partial<encountersApi.Procedure> = {}): encountersApi.Procedure =>
  ({
    id, encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' }, name, description: null, tooth_number: null,
    tooth_surface: null, quantity: 1, unit_price: '100.00', discount: '0.00', total_price: '100.00', status: 'completed', treatment_plan_id: null, planned_procedure_id: null,
    notes: null, performed_at: '2026-10-21T09:00:00.000Z', dental: null, ...over,
  }) as encountersApi.Procedure;

const ROWS = [procedure('pr1', 'Filling'), procedure('pr2', 'Scaling', { total_price: '50.00' }), procedure('pr3', 'X-ray', { status: 'cancelled' })];

const renderCard = (props: Partial<Parameters<typeof VisitServicesCard>[0]> = {}) => {
  const onCancelled = vi.fn();
  renderPage(
    <VisitServicesCard procedures={ROWS} plans={[]} showPlanBadges={false} editable onAdd={vi.fn()} onEdit={vi.fn()} onCancelled={onCancelled} {...props} />
  );
  return { onCancelled };
};

/** Reception notes N6/N7 (2026-10-21): select services, select all, cancel the selected ones; where the invoice comes from. */
describe('<VisitServicesCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.updateProcedure).mockReset().mockImplementation(async (id) => ({ ...ROWS.find((p) => p.id === id)!, status: 'cancelled' }));
  });

  it('confirms removal separately from cancellation', async () => {
    const user = userEvent.setup();
    const onRemoved = vi.fn();
    const removed = { id: 'pr1', encounter_id: 'e1' };
    vi.mocked(encountersApi.removeProcedure).mockResolvedValue(removed);
    renderCard({ onRemoved });
    const row = screen.getByRole('row', { name: /Filling/ });
    await user.click(within(row).getByRole('button', { name: 'Remove service: Filling' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Remove this service?' }));
    expect(encountersApi.removeProcedure).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Remove service' }));
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith(removed));
    expect(encountersApi.removeProcedure).toHaveBeenCalledWith('pr1', undefined);
  });

  it('Select all picks every open service (never a cancelled one) and Cancel selected cancels them one by one after a confirmation', async () => {
    const user = userEvent.setup();
    const { onCancelled } = renderCard();
    expect(screen.queryByRole('checkbox', { name: 'Select X-ray' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Cancel selected/ })).toBeNull();

    await user.click(screen.getByRole('checkbox', { name: 'Select all services' }));
    expect(screen.getByRole('checkbox', { name: 'Select Filling' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Scaling' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Cancel selected (2)' }));

    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel the selected services?' }));
    expect(dialog.getByText('Filling')).toBeInTheDocument();
    expect(dialog.getByText('Scaling')).toBeInTheDocument();
    expect(encountersApi.updateProcedure).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Cancel selected (2)' }));

    await waitFor(() => expect(onCancelled).toHaveBeenCalledTimes(1));
    expect(encountersApi.updateProcedure).toHaveBeenNthCalledWith(1, 'pr1', { status: 'cancelled' });
    expect(encountersApi.updateProcedure).toHaveBeenNthCalledWith(2, 'pr2', { status: 'cancelled' });
    expect(onCancelled.mock.calls[0][0].map((p: encountersApi.Procedure) => p.id)).toEqual(['pr1', 'pr2']);
    expect(await screen.findByText('Selected services cancelled (2)')).toBeInTheDocument();
  });

  it('one service can be picked alone; Keep them changes nothing', async () => {
    const user = userEvent.setup();
    const { onCancelled } = renderCard();
    await user.click(screen.getByRole('checkbox', { name: 'Select Scaling' }));
    await user.click(screen.getByRole('button', { name: 'Cancel selected (1)' }));
    await user.click(await screen.findByRole('button', { name: 'Keep them' }));
    expect(encountersApi.updateProcedure).not.toHaveBeenCalled();
    expect(onCancelled).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: 'Select Scaling' })).toBeChecked();
  });

  it('saves the doctor’s execution status and leaves cancellation separate', async () => {
    const user = userEvent.setup();
    const saved = { ...ROWS[0], execution_progress: 'partial' as const };
    vi.mocked(encountersApi.updateProcedure).mockResolvedValueOnce(saved);
    const onExecutionChanged = vi.fn();
    renderCard({ onExecutionChanged });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Procedure status for Filling' }), 'partial');
    expect(encountersApi.updateProcedure).toHaveBeenCalledWith('pr1', { execution_progress: 'partial' });
    expect(onExecutionChanged).toHaveBeenCalledWith(saved);
    expect(screen.queryByRole('combobox', { name: 'Procedure status for X-ray' })).toBeNull();
  });

  it('a refused cancel stops there: what was cancelled is reported, the error is shown, the rest stays selected', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.updateProcedure)
      .mockResolvedValueOnce({ ...ROWS[0], status: 'cancelled' })
      .mockRejectedValueOnce(makeApiError(409, 'The visit is no longer open'));
    const { onCancelled } = renderCard();
    await user.click(screen.getByRole('checkbox', { name: 'Select all services' }));
    await user.click(screen.getByRole('button', { name: 'Cancel selected (2)' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel selected (2)' }));
    expect(await screen.findByText('The visit is no longer open')).toBeInTheDocument();
    expect(onCancelled).toHaveBeenCalledWith([expect.objectContaining({ id: 'pr1', status: 'cancelled' })]);
    expect(screen.getByRole('checkbox', { name: 'Select Scaling' })).toBeChecked();
  });

  it('a finished visit (not editable) has no boxes, no add and no cancel, and shows the billing line it is given', () => {
    renderCard({ editable: false, billing: <p>billing line</p> });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add procedure' })).toBeNull();
    expect(screen.getByTestId('visit-services-billing')).toHaveTextContent('billing line');
    expect(screen.getByTestId('visit-total')).toHaveTextContent('150.00');
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderCard();
    expect(screen.getByRole('checkbox', { name: 'تحديد كل الخدمات' })).toBeInTheDocument();
  });

  // Owner 2026-10-24 (MVP v1.38 §12 rule 35): the consultation is the visit's first service.
  describe('the consultation row', () => {
    const consultation = (over: Partial<VisitConsultation> = {}): VisitConsultation => ({
      visit_category: 'new_consultation', fee: '200.00', amount: '200.00', state: 'pending', invoice: null, no_charge_reason: null, ...over,
    });

    it('comes first, counts in the visit total, is never selectable and says it is billed at completion', () => {
      renderCard({ consultation: consultation() });
      const row = screen.getByTestId('visit-consultation');
      expect(within(row).getByText('New consultation')).toBeInTheDocument();
      expect(within(row).getByText('Added to the invoice when the visit is completed')).toBeInTheDocument();
      expect(within(row).queryByRole('checkbox')).toBeNull();
      expect(within(row).queryByRole('button', { name: 'Edit' })).toBeNull();
      expect(screen.getAllByRole('row')[1]).toBe(row);
      expect(screen.getByTestId('visit-total')).toHaveTextContent('350.00');
    });

    it('a finished visit not yet invoiced reads Not invoiced', () => {
      renderCard({ editable: false, completed: true, consultation: consultation() });
      expect(within(screen.getByTestId('visit-consultation')).getByText('Not invoiced')).toBeInTheDocument();
    });

    it('names the invoice that bills it and opens it; a draft has no number yet', async () => {
      const user = userEvent.setup();
      const onOpenInvoice = vi.fn();
      renderCard({ consultation: consultation({ state: 'check_in_invoice', invoice: { id: 'inv1', invoice_number: 'INV-2026-00012', status: 'paid' } }), onOpenInvoice });
      const row = within(screen.getByTestId('visit-consultation'));
      expect(row.getByText('Check-in invoice — Paid')).toBeInTheDocument();
      await user.click(row.getByRole('button', { name: 'INV-2026-00012' }));
      expect(onOpenInvoice).toHaveBeenCalledWith('inv1');
    });

    // 049 (MVP v1.47 §12 rule 35): a fee never chosen is not "no fee" — the consultation is undecided.
    it('reads *Fee not set* when the category\'s fee was never chosen, with *Set the fee* for who may set fees', () => {
      renderCard({ consultation: consultation({ fee: null, amount: '0.00', state: 'fee_not_set' }) });
      const row = within(screen.getByTestId('visit-consultation'));
      expect(row.getByText('Fee not set')).toBeInTheDocument();
      // The default test user holds no Services Write: no link it could not use.
      expect(row.queryByRole('link', { name: 'Set the fee' })).toBeNull();
    });

    it('a visit with only the consultation shows the table, not the empty state; no fee and waived read so', async () => {
      renderCard({ procedures: [], consultation: consultation({ visit_category: 'follow_up', fee: '0.00', amount: '0.00', state: 'no_fee' }) });
      expect(within(screen.getByTestId('visit-consultation')).getByText('Follow-up consultation')).toBeInTheDocument();
      expect(within(screen.getByTestId('visit-consultation')).getByText('No fee')).toBeInTheDocument();
      expect(screen.queryByText('No procedures recorded')).toBeNull();
      expect(screen.getByTestId('visit-total')).toHaveTextContent('0.00');
    });

    it('reads in Arabic', async () => {
      await switchLanguage('ar');
      renderCard({ consultation: consultation({ state: 'no_charge', amount: '0.00', no_charge_reason: 'waived' }) });
      expect(within(screen.getByTestId('visit-consultation')).getByText('استشارة جديدة')).toBeInTheDocument();
    });
  });

  /** 051 (MVP v1.49 §9 rules 26–27; spec FR-016, US6 scenario 3): each row's teeth and the diagnosis it treats. */
  describe('Tooth and Linked to (051)', () => {
    afterEach(() => resetPreferences());

    const fdiUser = { ...adminUser, preferences: { ...adminUser.preferences, tooth_label_mode: 'fdi' } };
    const linked = (over: Partial<encountersApi.LinkedDiagnosis> = {}): encountersApi.LinkedDiagnosis => ({
      id: 'd1', code: 'K02.52', name: 'Dentin caries', name_ar: 'تسوس العاج', encounter_id: 'e1', ...over,
    });
    const TEETH_ROWS = [
      procedure('pr1', 'Filling', { tooth_number: 18, tooth_surface: ['M', 'O'], diagnosis_id: 'd1', diagnosis: linked() }),
      procedure('pr2', 'Partial denture', {
        tooth_number: 4, dental: { tooth_procedure_id: 'tp', kind: 'removable_partial_denture', material: null, covered_teeth: [4, 5, 12], shade: null, notes: null },
        diagnosis_id: 'd2', diagnosis: linked({ id: 'd2', code: null, name: 'Edentulism', name_ar: null, encounter_id: 'e0' }),
      }),
      procedure('pr3', 'Oral hygiene advice'),
    ];
    const cellsOf = (name: string) => within(screen.getByText(name).closest('tr') as HTMLElement);

    it("shows each row's tooth with its surfaces in the reader's notation, the covered teeth of spanning work, or —", () => {
      renderPage(<VisitServicesCard procedures={TEETH_ROWS} plans={[]} showPlanBadges={false} editable onAdd={vi.fn()} onEdit={vi.fn()} onCancelled={vi.fn()} />, { user: fdiUser });
      expect(screen.getByRole('columnheader', { name: 'Tooth' })).toBeInTheDocument();
      expect(cellsOf('Filling').getByTestId('service-teeth')).toHaveTextContent('37 (M, O)');
      expect(cellsOf('Partial denture').getByTestId('service-teeth')).toHaveTextContent('15, 14, 24');
      expect(cellsOf('Oral hygiene advice').getByTestId('service-teeth')).toHaveTextContent('—');
    });

    it('names the linked diagnosis with its code, marks one from an earlier visit, and — without one', () => {
      renderPage(<VisitServicesCard procedures={TEETH_ROWS} plans={[]} showPlanBadges={false} editable={false} onAdd={vi.fn()} onEdit={vi.fn()} onCancelled={vi.fn()} />);
      expect(screen.getByRole('columnheader', { name: 'Linked to' })).toBeInTheDocument();
      const filling = cellsOf('Filling').getByTestId('service-diagnosis');
      expect(filling).toHaveTextContent('K02.52');
      expect(filling).toHaveTextContent('Dentin caries');
      expect(filling).not.toHaveTextContent('Earlier visit');
      expect(cellsOf('Partial denture').getByTestId('service-diagnosis')).toHaveTextContent('Edentulism');
      expect(cellsOf('Partial denture').getByTestId('service-diagnosis')).toHaveTextContent('Earlier visit');
      expect(cellsOf('Oral hygiene advice').getByTestId('service-diagnosis')).toHaveTextContent('—');
    });

    it('names the diagnosis in Arabic for an Arabic reader', async () => {
      await switchLanguage('ar');
      const localizedRows = TEETH_ROWS.map((p) => ({ ...p, diagnosis: p.diagnosis ? { ...p.diagnosis, name: 'تسوس العاج' } : p.diagnosis }));
      renderPage(<VisitServicesCard procedures={localizedRows} plans={[]} showPlanBadges={false} editable={false} onAdd={vi.fn()} onEdit={vi.fn()} onCancelled={vi.fn()} />);
      expect(cellsOf('Filling').getByTestId('service-diagnosis')).toHaveTextContent('تسوس العاج');
      expect(screen.getByRole('columnheader', { name: 'السن' })).toBeInTheDocument();
    });

    it('lists the tooth beside each name when cancelling the selected services', async () => {
      const user = userEvent.setup();
      renderPage(<VisitServicesCard procedures={TEETH_ROWS} plans={[]} showPlanBadges={false} editable onAdd={vi.fn()} onEdit={vi.fn()} onCancelled={vi.fn()} />, { user: fdiUser });
      await user.click(screen.getByRole('checkbox', { name: 'Select Filling' }));
      await user.click(screen.getByRole('button', { name: 'Cancel selected (1)' }));
      const dialog = await screen.findByRole('dialog', { name: 'Cancel the selected services?' });
      expect(within(dialog).getByRole('listitem')).toHaveTextContent('Filling · 37 (M, O)');
    });
  });
});

/**
 * 052 (MVP v1.50 §12 rule 35, *Collected by*; owner decisions D2a–b): each row of the visit's services names the invoice that bills
 * it with its collection state and, for Payments Read holders (the server sends `collected_by`), who took the money ("Mona +1",
 * one click lists them); a doctor gets the state only (`collected_by: null`); a row on no invoice reads *Not billed yet*.
 */
describe('<VisitServicesCard> — Collected by (052)', () => {
  const consultation: VisitConsultation = {
    visit_category: 'new_consultation', fee: '200.00', amount: '200.00', state: 'check_in_invoice', invoice: { id: 'chk', invoice_number: 'INV-2026-00007', status: 'paid' }, no_charge_reason: null,
  };
  const invoice = (over: Partial<VisitBillingInvoice>): VisitBillingInvoice => ({
    id: 'inv1', invoice_number: 'INV-2026-00012', status: 'partially_paid', bill_as: 'coverage', source: 'visit', supplementary: false, patient_balance: '10.00', insurer_balance: '0.00',
    collected_by: null, ...over,
  });
  const collection = (names: boolean): VisitBilling => ({
    encounter_status: 'in_progress',
    can_bill_insurance: false,
    unbilled_count: 1,
    bill_out_of_date: true,
    consultation,
    rows: { pr1: { invoice_id: 'inv1', via_plan: false }, pr2: { invoice_id: null, via_plan: false } },
    invoices: [
      invoice({
        id: 'chk', invoice_number: 'INV-2026-00007', status: 'paid', source: 'check_in', patient_balance: '0.00',
        collected_by: names ? [{ id: 'u3', name: 'Mona Desk', name_ar: null, employee_number: null, amount: '230.00', method: 'cash', last_paid_at: '2026-10-28T08:00:00.000Z', count: 1 }] : null,
      }),
      invoice({
        collected_by: names
          ? [
              { id: 'u3', name: 'Mona Desk', name_ar: null, employee_number: 'R-7', amount: '50.00', method: 'cash', last_paid_at: '2026-10-28T09:00:00.000Z', count: 1 },
              { id: 'u4', name: 'Adel Accounts', name_ar: null, employee_number: null, amount: '55.00', method: 'card', last_paid_at: '2026-10-28T09:10:00.000Z', count: 1 },
            ]
          : null,
      }),
    ],
  });

  beforeEach(async () => {
    await switchLanguage('en');
  });

  const rowOf = (name: string) => screen.getByRole('row', { name: new RegExp(name) });

  it('numbers services and separates payment state, collector code and invoice number', async () => {
    const user = userEvent.setup();
    const onOpenInvoice = vi.fn();
    renderCard({ editable: false, consultation, collection: collection(true), onOpenInvoice });
    expect(screen.getByRole('columnheader', { name: 'Collected by' })).toBeInTheDocument();
    const filling = within(rowOf('Filling'));
    expect(filling.getAllByRole('cell')[0]).toHaveTextContent('2');
    expect(screen.getByRole('columnheader', { name: 'Payment status' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Invoice number' })).toBeInTheDocument();
    expect(filling.getByText('Part paid')).toBeInTheDocument();
    await user.click(filling.getByRole('button', { name: 'Mona Desk · R-7 +1' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Who collected INV-2026-00012' }));
    expect(dialog.getByText(/Mona Desk/)).toBeInTheDocument();
    expect(dialog.getByText(/No. R-7/)).toBeInTheDocument();
    expect(dialog.getByText(/Adel Accounts/)).toBeInTheDocument();
    expect(dialog.getByText(/Card · last/)).toBeInTheDocument();

    // The consultation row: the check-in invoice, paid, taken by the desk.
    expect(within(screen.getByTestId('visit-consultation')).getByRole('button', { name: 'Mona Desk' })).toBeInTheDocument();
    // A service on no invoice yet; a cancelled one shows nothing.
    expect(within(rowOf('Scaling')).getByText('Not billed yet')).toBeInTheDocument();
    expect(within(rowOf('X-ray')).queryByText('Not billed yet')).toBeNull();

    await user.click(within(rowOf('Filling')).getByRole('button', { name: 'INV-2026-00012' }));
    expect(onOpenInvoice).toHaveBeenCalledWith('inv1');
  });

  it('shows the collector identity without collection details for the assigned provider', async () => {
    const user = userEvent.setup();
    const billing = collection(false);
    billing.invoices[1].collected_by = [{ id: 'u3', name: 'Mona Desk', name_ar: null, employee_number: 'R-7' }];
    renderCard({ editable: false, consultation, collection: billing });
    await user.click(within(rowOf('Filling')).getByRole('button', { name: 'Mona Desk · R-7' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Who collected INV-2026-00012' }));
    expect(dialog.getByText(/Mona Desk/)).toBeInTheDocument();
    expect(dialog.queryByText(/last/)).not.toBeInTheDocument();
  });

  it('shows only the state when the server withholds collectors', () => {
    renderCard({ editable: false, consultation, collection: collection(false) });
    const filling = within(rowOf('Filling'));
    expect(filling.getByText('Part paid')).toBeInTheDocument();
    expect(screen.queryByText(/Mona Desk/)).toBeNull();
  });

  it('without the billing read (or on a cancelled visit) there is no Collected by column', () => {
    renderCard({ editable: false, consultation });
    expect(screen.queryByRole('columnheader', { name: 'Collected by' })).toBeNull();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderCard({ editable: false, consultation, collection: collection(true) });
    expect(screen.getByRole('columnheader', { name: 'حصّلها' })).toBeInTheDocument();
    expect(within(rowOf('Scaling')).getByText('لم تُفوتر بعد')).toBeInTheDocument();
  });
});
