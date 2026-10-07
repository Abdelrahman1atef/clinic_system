import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProcedureDialog from '../../../components/encounters/ProcedureDialog';
import * as encountersApi from '../../../api/encounters';
import * as dentalApi from '../../../api/dental';
import * as servicesApi from '../../../api/services';
import * as providersApi from '../../../api/providers';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/dental');
vi.mock('../../../api/encounters', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/encounters')>()), addProcedure: vi.fn(), updateProcedure: vi.fn() }));
vi.mock('../../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/services')>()), list: vi.fn() }));
vi.mock('../../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/providers')>()), list: vi.fn() }));
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/treatment-plans')>()), listForPatient: vi.fn() }));

const withInvoices = (update: boolean) => ({
  ...adminUser,
  permissions: [...adminUser.permissions.filter((p) => p !== 'invoices:update'), 'invoices:read', ...(update ? ['invoices:update'] : [])],
  scopes: { ...adminUser.scopes, 'invoices:read': 'all', ...(update ? { 'invoices:update': 'all' } : {}) },
});

const procedure = {
  id: 'proc1', encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u1', first_name: 'A', last_name: 'B' }, name: 'Filling', description: null,
  tooth_number: null, tooth_surface: [], quantity: 1, unit_price: '100.00', discount: '0.00', total_price: '100.00', status: 'completed', treatment_plan_id: null,
  planned_procedure_id: null, notes: null, performed_at: '2026-10-02T09:00:00.000Z', dental: null,
} as unknown as encountersApi.Procedure;

/**
 * 022 US7 (§21 Billing 5, contracts/ui.md *Procedure form*): cancelling a procedure of an issued invoice answers with
 * `billing.credit_note_suggested`; with Invoices Update the dialog offers *Create credit note*, otherwise it points to the accounts desk.
 */
describe('ProcedureDialog — credit-note prompt', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([] as never);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
    vi.mocked(dentalApi.listTeeth).mockReset().mockResolvedValue([]);
    vi.mocked(encountersApi.updateProcedure)
      .mockReset()
      .mockResolvedValue({ ...procedure, status: 'cancelled', warnings: ['billing.credit_note_suggested'] } as encountersApi.Procedure);
  });

  const cancel = async (u: ReturnType<typeof userEvent.setup>) => {
    const dialog = await screen.findByRole('dialog');
    await u.click(within(dialog).getByRole('button', { name: 'Cancel procedure' }));
    await u.click(within(dialog).getAllByRole('button', { name: 'Cancel procedure' }).at(-1)!);
    return dialog;
  };

  it('offers Create credit note with the procedure when the user may update invoices; it is the second click after confirming the cancel', async () => {
    const u = userEvent.setup();
    const onSaved = vi.fn();
    const onCreateCreditNote = vi.fn();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={procedure} onClose={() => {}} onSaved={onSaved} onCreateCreditNote={onCreateCreditNote} />, { user: withInvoices(true) as typeof adminUser });
    const dialog = await cancel(u);
    expect(await within(dialog).findByTestId('procedure-warnings')).toHaveTextContent('credit note is needed');
    await u.click(within(dialog).getByRole('button', { name: 'Create credit note' }));
    expect(onCreateCreditNote).toHaveBeenCalledWith('proc1');
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'proc1', status: 'cancelled' }), expect.anything());
  });

  it('without Invoices Update it says to ask the accounts desk and offers no credit-note button', async () => {
    const u = userEvent.setup();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={procedure} onClose={() => {}} onSaved={() => {}} onCreateCreditNote={() => {}} />, { user: withInvoices(false) as typeof adminUser });
    const dialog = await cancel(u);
    expect(await within(dialog).findByText(/ask the accounts desk/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Create credit note' })).toBeNull();
  });

  it('a cancel without warnings closes straight away', async () => {
    const u = userEvent.setup();
    vi.mocked(encountersApi.updateProcedure).mockResolvedValue({ ...procedure, status: 'cancelled' } as encountersApi.Procedure);
    const onSaved = vi.fn();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={procedure} onClose={() => {}} onSaved={onSaved} />, { user: withInvoices(true) as typeof adminUser });
    await cancel(u);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }));
    expect(screen.queryByTestId('procedure-warnings')).toBeNull();
  });
});
