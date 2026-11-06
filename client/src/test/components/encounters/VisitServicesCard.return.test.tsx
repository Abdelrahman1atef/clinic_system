import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VisitServicesCard } from '../../../components/encounters/VisitServicesCard';
import * as encountersApi from '../../../api/encounters';
import * as invoicesApi from '../../../api/invoices';
import * as returnsApi from '../../../api/returns';
import type { VisitBilling, VisitBillingInvoice, VisitConsultation } from '../../../api/invoices';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/invoices', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/invoices')>()), get: vi.fn() }));
vi.mock('../../../api/returns', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/returns')>()), request: vi.fn() }));

const procedure = (id: string, name: string, over: Partial<encountersApi.Procedure> = {}): encountersApi.Procedure =>
  ({
    id, encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' }, name, description: null, tooth_number: null,
    tooth_surface: null, quantity: 1, unit_price: '100.00', discount: '0.00', total_price: '100.00', status: 'completed', treatment_plan_id: null, planned_procedure_id: null,
    notes: null, performed_at: '2026-10-21T09:00:00.000Z', dental: null, ...over,
  }) as encountersApi.Procedure;

const ROWS = [procedure('pr1', 'Filling'), procedure('pr2', 'Scaling', { total_price: '50.00' }), procedure('pr3', 'Crown')];

const consultation: VisitConsultation = {
  visit_category: 'new_consultation', fee: '200.00', amount: '200.00', state: 'visit_invoice', invoice: { id: 'inv1', invoice_number: 'INV-2026-00012', status: 'issued' }, no_charge_reason: null,
};
const invoice: VisitBillingInvoice = {
  id: 'inv1', invoice_number: 'INV-2026-00012', status: 'issued', bill_as: 'coverage', source: 'visit', supplementary: false, patient_balance: '100.00', insurer_balance: '0.00', collected_by: null,
};
const openRequest = {
  id: 'rr1', status: 'requested', kind: 'whole', reason: 'Wrong tooth', patient_amount: null, insurer_amount: null, created_at: '2026-10-22T09:00:00.000Z', decided_at: null, decision_reason: null,
  invoice: { id: 'inv1', invoice_number: 'INV-2026-00012', patient: { id: 'p1', patient_number: 'P-1', name: 'Sara Ali', name_ar: null } }, line: { id: 'it1', description: 'Crown' },
  procedure: { id: 'pr3', name: 'Crown', status: 'completed', tooth_number: null, encounter_id: 'e1' }, requested_by: { id: 'u3', name: 'Rana Reception', name_ar: null }, decided_by: null, credit_note: null,
} as returnsApi.ReturnRequest;

/** pr1 and pr3 are on the issued invoice (locked; pr3 has an open return request), pr2 is not billed yet. */
const collection: VisitBilling = {
  encounter_status: 'completed',
  can_bill_insurance: false,
  unbilled_count: 1,
  bill_out_of_date: false,
  consultation,
  invoices: [invoice],
  rows: {
    pr1: { invoice_id: 'inv1', via_plan: false, locked: true, locked_invoice: { id: 'inv1', invoice_number: 'INV-2026-00012' }, return_request: null },
    pr2: { invoice_id: null, via_plan: false, locked: false, locked_invoice: null, return_request: null },
    pr3: { invoice_id: 'inv1', via_plan: false, locked: true, locked_invoice: { id: 'inv1', invoice_number: 'INV-2026-00012' }, return_request: openRequest },
  },
};

const requester = { ...adminUser, permissions: [...adminUser.permissions, 'invoices:request_return'], scopes: { ...adminUser.scopes, 'invoices:request_return': 'all' } };

const renderCard = (props: Partial<Parameters<typeof VisitServicesCard>[0]> = {}, user: typeof adminUser = requester as typeof adminUser) => {
  const onReturnRequested = vi.fn();
  renderPage(
    <VisitServicesCard
      procedures={ROWS}
      plans={[]}
      showPlanBadges={false}
      editable
      onAdd={vi.fn()}
      onEdit={vi.fn()}
      onCancelled={vi.fn()}
      collection={collection}
      onReturnRequested={onReturnRequested}
      {...props}
    />,
    { user }
  );
  return { onReturnRequested };
};

const rowOf = (name: string) => within(screen.getByRole('row', { name: new RegExp(name) }));

/**
 * v1.63.8 (MVP §12 rule 44): a service on an issued invoice is billed and locked - no Edit, no Cancel, no select box; it names its invoice
 * and offers *Request return* (Invoices Request return) or, once asked, shows *Return requested*.
 */
describe('<VisitServicesCard> - billed services (rule 44)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue({
      id: 'inv1', items: [{ id: 'it1', procedure_id: 'pr1', patient_share: '100.00', patient_tax: '15.00', insurer_share: '0.00', insurer_tax: '0.00' }],
    } as unknown as invoicesApi.Invoice);
    vi.mocked(returnsApi.request).mockReset().mockResolvedValue(openRequest);
  });

  it('a billed service names its invoice, has no Edit and no select box, and offers Request return; an unbilled one is as before', () => {
    renderCard();
    const filling = rowOf('Filling');
    expect(filling.getByText('Billed on invoice INV-2026-00012')).toBeInTheDocument();
    expect(filling.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(filling.queryByRole('checkbox')).toBeNull();
    expect(filling.getByRole('button', { name: 'Request return' })).toBeInTheDocument();

    const scaling = rowOf('Scaling');
    expect(scaling.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(scaling.getByRole('checkbox', { name: 'Select Scaling' })).toBeInTheDocument();
    expect(scaling.queryByRole('button', { name: 'Request return' })).toBeNull();
    expect(screen.queryByText('Select Filling')).toBeNull();
  });

  it('Select all never picks a billed service', async () => {
    const user = userEvent.setup();
    renderCard();
    await user.click(screen.getByRole('checkbox', { name: 'Select all services' }));
    expect(screen.getByRole('checkbox', { name: 'Select Scaling' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Cancel selected (1)' })).toBeInTheDocument();
  });

  it('a service with an open request shows Return requested and who asked, instead of the button', () => {
    renderCard();
    const crown = rowOf('Crown');
    expect(crown.getByTestId('return-requested')).toHaveTextContent('Return requested');
    expect(crown.getByText('Asked by Rana Reception')).toBeInTheDocument();
    expect(crown.queryByRole('button', { name: 'Request return' })).toBeNull();
    expect(crown.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('a finished visit (not editable) still offers Request return on a billed service, and no Edit anywhere', () => {
    renderCard({ editable: false });
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(rowOf('Filling').getByRole('button', { name: 'Request return' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
  });

  it('without Invoices Request return the note shows but there is neither the button nor Edit', () => {
    renderCard({}, adminUser);
    const filling = rowOf('Filling');
    expect(filling.getByText('Billed on invoice INV-2026-00012')).toBeInTheDocument();
    expect(filling.queryByRole('button', { name: 'Request return' })).toBeNull();
    expect(filling.queryByRole('button', { name: 'Edit' })).toBeNull();
    // The badge is information, not a grant: anyone who sees the row sees the open request.
    expect(rowOf('Crown').getByTestId('return-requested')).toBeInTheDocument();
  });

  it('a visit with nothing billed has no Actions column when it is not editable', () => {
    renderCard({
      editable: false,
      collection: { ...collection, rows: { pr1: { invoice_id: null, via_plan: false, locked: false, locked_invoice: null, return_request: null } } },
    });
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).toBeNull();
  });

  it('Request return opens the dialog; sending a whole-line request tells the page to read the billing again', async () => {
    const user = userEvent.setup();
    const { onReturnRequested } = renderCard();
    await user.click(rowOf('Filling').getByRole('button', { name: 'Request return' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Request return' }));
    expect(dialog.getByText(/Filling is on invoice INV-2026-00012/)).toBeInTheDocument();
    await user.type(dialog.getByLabelText(/Reason/), 'Wrong tooth');
    await user.click(dialog.getByRole('button', { name: 'Send request' }));
    await waitFor(() => expect(returnsApi.request).toHaveBeenCalledWith('pr1', { reason: 'Wrong tooth', kind: 'whole' }));
    await waitFor(() => expect(onReturnRequested).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Return requested - the accounts desk will decide')).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderCard();
    expect(rowOf('Filling').getByText('مُفوترة على الفاتورة INV-2026-00012')).toBeInTheDocument();
    expect(rowOf('Filling').getByRole('button', { name: 'طلب إرجاع' })).toBeInTheDocument();
    expect(rowOf('Crown').getByText('تم طلب الإرجاع')).toBeInTheDocument();
  });
});
