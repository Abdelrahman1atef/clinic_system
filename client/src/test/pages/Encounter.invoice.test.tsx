import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import Encounter from '../../pages/Encounter';
import * as encountersApi from '../../api/encounters';
import * as appointmentsApi from '../../api/appointments';
import * as patientsApi from '../../api/patients';
import * as perioApi from '../../api/perio';
import * as documentsApi from '../../api/documents';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as catalogApi from '../../api/clinical-catalog';
import * as servicesApi from '../../api/services';
import * as providersApi from '../../api/providers';
import * as invoicesApi from '../../api/invoices';
import { intakeApi } from '../../api/intake';
import { renderPage } from '../render';
import { doctorUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/dental');
vi.mock('../../api/clinical-catalog');
vi.mock('../../api/invoices');
vi.mock('../../api/perio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/perio')>();
  return { ...actual, create: vi.fn(), list: vi.fn() };
});
vi.mock('../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/documents')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), toothCounts: vi.fn() };
});
vi.mock('../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/treatment-plans')>();
  return { ...actual, create: vi.fn(), listForPatient: vi.fn(), addPhase: vi.fn() };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/encounters')>();
  return { ...actual, get: vi.fn(), update: vi.fn(), updateFollowUp: vi.fn(), complete: vi.fn(), cancel: vi.fn(), reopen: vi.fn(), updateProcedure: vi.fn(), findingSuggestions: vi.fn(async () => []) };
});
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, get: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  // 064: the visit's cards read the patient (photo) with Patients Read - answered here so no test reaches the network.
  return { ...actual, appointments: vi.fn(), get: vi.fn(async () => ({ id: 'p1', photo_url: null }) as never) };
});
vi.mock('../../api/coverage', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/coverage')>()), get: vi.fn(async () => null) }));
vi.mock('../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const detail = (over: Partial<encountersApi.EncounterDetail> = {}): encountersApi.EncounterDetail => ({
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04', start_time: '2026-10-04T09:00:00.000Z', end_time: null,
  status: 'in_progress', chief_complaint: 'Toothache', clinical_notes: null, examination_notes: null,
  follow_up_needed: false, follow_up_date: null, follow_up_notes: null, cancel_reason: null,
  patient: {
    id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', date_of_birth: '1990-02-01', gender: 'female', phone: '+966500000001',
    alerts: { allergies: null, chronic_conditions: null, current_medications: null, no_show_flag: false },
  },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', is_provider: true },
  appointment: null,
  diagnoses: [],
  procedures: [],
  ...over,
});
const completed = (over: Partial<encountersApi.EncounterDetail> = {}) => detail({ status: 'completed', end_time: '2026-10-04T09:40:00.000Z', ...over });

const summary = (over: Partial<invoicesApi.InvoiceSummary> = {}): invoicesApi.InvoiceSummary => ({
  id: 'inv1', invoice_number: null, invoice_date: '2026-10-04', due_date: null, status: 'draft', patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-00001' },
  encounter_id: 'e1', treatment_plan_id: null, provider: null, insurance_company: null, file_type: 'cash', total: '115.00', patient_total: '115.00', insurer_total: '0.00',
  patient_balance: '115.00', insurer_balance: '0.00', ...over,
});

/** The doctor reads invoices (summary); the accountant-style user also creates them. */
const reader = { ...doctorUser, permissions: [...doctorUser.permissions, 'invoices:read'], scopes: { ...doctorUser.scopes, 'invoices:read': 'summary' } };
const creator = { ...doctorUser, permissions: [...doctorUser.permissions, 'invoices:read', 'invoices:create'], scopes: { ...doctorUser.scopes, 'invoices:read': 'all', 'invoices:create': 'all' } };

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}</p>;
};

const renderVisit = (user: typeof doctorUser, route = '/encounters/e1') =>
  renderPage(<Encounter />, {
    route,
    path: '/encounters/:id',
    user,
    extraRoutes: (
      <>
        <Route path="/billing/invoices/:id" element={<Where />} />
        <Route path="/today" element={<Where />} />
      </>
    ),
  });

/** 022 US2 (contracts/ui.md *021 places*): *Open invoice* in *Next steps* and *Open / Create invoice* in the visit header. */
describe('<Encounter> — 022 US2: invoice entry points', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    sessionStorage.clear();
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(encountersApi.complete).mockReset();
    vi.mocked(appointmentsApi.get).mockReset();
    vi.mocked(patientsApi.appointments).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(intakeApi.getForEncounter).mockReset().mockResolvedValue(null);
    vi.mocked(intakeApi.getForAppointment).mockReset().mockResolvedValue(null);
    vi.mocked(invoicesApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 5 });
    vi.mocked(invoicesApi.forEncounter).mockReset();
    vi.mocked(invoicesApi.visitConsultation)
      .mockReset()
      .mockResolvedValue({ visit_category: 'new_consultation', fee: '150.00', amount: '150.00', state: 'pending', invoice: null, no_charge_reason: null });
  });
  afterEach(() => sessionStorage.clear());

  it('opens the scoped patient statement from the history header without loading it inline', async () => {
    vi.mocked(invoicesApi.statement).mockResolvedValueOnce({
      patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-00001' },
      currency: 'SAR', period: { from: null, to: null }, scope: 'summary',
      truncated: false, limit: 100, generated_at: '2026-11-24T00:00:00Z', tables: [],
      totals: { billed: '100.00', paid: null, credited: null, owing: '70.00', credit_due: '0.00' },
    });
    renderVisit(reader, '/encounters/e1?panel=history');
    const history = await screen.findByTestId('patient-visit-history');
    const trigger = within(history).getByRole('button', { name: 'Patient statement' });
    expect(invoicesApi.statement).not.toHaveBeenCalled();
    await userEvent.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Patient statement' });
    expect(await within(dialog).findByText('Outstanding')).toBeInTheDocument();
    expect(within(dialog).queryByText('Paid')).toBeNull();
    expect(invoicesApi.statement).toHaveBeenCalledWith('p1');
  });

  it('shows the credit note and no outstanding charge on a fully credited invoice', async () => {
    const totals = { billed: '100.00', paid: '0.00', credited: '100.00', owing: '0.00', credit_due: '0.00' };
    vi.mocked(invoicesApi.statement).mockResolvedValueOnce({
      patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-00001' },
      currency: 'SAR', period: { from: null, to: null }, scope: 'all',
      truncated: false, limit: 100, generated_at: '2026-11-26T00:00:00Z', totals,
      tables: [{
        number: 1, doctor: null, totals, rows: [{
          invoice_id: 'inv-return', invoice_number: 'INV-RETURN', status: 'refunded', date: '2026-11-26', time: '12:00',
          visit: null, lines: [], ...totals, insurer: { billed: '0.00', balance: '0.00' },
          payments: [], credit_notes: [{ id: 'credit', credit_number: 'CN-RETURN', date: '2026-11-26', amount: '100.00' }],
          return_requested: [],
        }],
      }],
    });
    renderVisit(creator, '/encounters/e1?panel=history');
    const history = await screen.findByTestId('patient-visit-history');
    await userEvent.click(within(history).getByRole('button', { name: 'Patient statement' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Patient statement' }));
    const credited = await dialog.findByRole('row', { name: /INV-RETURN/ });
    expect(credited).toHaveTextContent('Refunded');
    expect(credited).toHaveTextContent('Patient share fully credited');
    expect(credited).toHaveTextContent('CN-RETURN');
    expect(within(credited).getAllByRole('cell').at(-1)).toHaveTextContent(/0\.00/);
  });
  it('warns the doctor when the patient has an issued invoice with a remaining balance', async () => {
    vi.mocked(invoicesApi.outstandingFor).mockResolvedValueOnce({ items: [summary()], total: 1 });
    renderVisit(reader);
    expect(await screen.findByText('This patient has unpaid invoices.')).toBeInTheDocument();
    expect(invoicesApi.outstandingFor).toHaveBeenCalledWith('p1');
  });
  // Owner 2026-10-24 (MVP v1.38 §12 rule 35): the consultation is the first of the visit's services.
  it('the services list starts with the consultation the visit asks for', async () => {
    renderVisit(reader);
    await screen.findByText('Visit ENC-00001');
    const row = await screen.findByTestId('visit-consultation');
    expect(row).toHaveTextContent('New consultation');
    expect(row).toHaveTextContent('150.00');
    expect(invoicesApi.visitConsultation).toHaveBeenCalledWith('e1');
  });

  it('Next steps offers Open invoice from the completion response (1 click, no request first)', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.complete).mockResolvedValue(completed({ invoice_id: 'inv1' }));
    renderVisit(reader);
    await screen.findByText('Visit ENC-00001');
    await user.click(screen.getAllByRole('button', { name: 'Close visit' })[0]);
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    const panel = within(await screen.findByRole('region', { name: 'Next steps' }));
    await user.click(panel.getByRole('button', { name: 'Open invoice' }));
    expect(await screen.findByText('target /billing/invoices/inv1')).toBeInTheDocument();
    expect(invoicesApi.forEncounter).not.toHaveBeenCalled();
  });

  it('a completed visit asks for its own invoice and shows Open invoice in the header and in Next steps after a reload', async () => {
    const user = userEvent.setup();
    sessionStorage.setItem('visit.justCompleted', 'e1');
    vi.mocked(encountersApi.get).mockResolvedValue(completed());
    vi.mocked(invoicesApi.list).mockResolvedValue({ items: [summary({ id: 'old', status: 'cancelled' }), summary()], total: 2, skip: 0, take: 5 });
    renderVisit(reader);
    await screen.findByText('Visit ENC-00001');
    await waitFor(() => expect(invoicesApi.list).toHaveBeenCalledWith({ encounter_id: 'e1', take: 5 }));
    const panel = within(await screen.findByRole('region', { name: 'Next steps' }));
    expect(await panel.findByRole('button', { name: 'Open invoice' })).toBeInTheDocument();
    const header = screen.getAllByRole('button', { name: 'Open invoice' }).filter((b) => !screen.getByRole('region', { name: 'Next steps' }).contains(b));
    expect(header).toHaveLength(1);
    await user.click(header[0]);
    expect(await screen.findByText('target /billing/invoices/inv1')).toBeInTheDocument();
  });

  it('offers Create invoice in the header when the visit has none and the user may create one; it opens the new draft', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.get).mockResolvedValue(completed());
    vi.mocked(invoicesApi.forEncounter).mockResolvedValue({ ...summary({ id: 'inv9' }) } as never);
    renderVisit(creator);
    await screen.findByText('Visit ENC-00001');
    await user.click(await screen.findByRole('button', { name: 'Create invoice' }));
    await waitFor(() => expect(invoicesApi.forEncounter).toHaveBeenCalledWith('e1'));
    expect(await screen.findByText('target /billing/invoices/inv9')).toBeInTheDocument();
  });

  it('a reader who cannot create sees no Create invoice', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(completed());
    renderVisit(reader);
    await screen.findByText('Visit ENC-00001');
    await waitFor(() => expect(invoicesApi.list).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /invoice/i })).toBeNull();
  });

  it('without Invoices Read the page makes no invoice request and shows no invoice button', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(completed());
    renderVisit(doctorUser);
    await screen.findByText('Visit ENC-00001');
    expect(invoicesApi.list).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /invoice/i })).toBeNull();
    expect(screen.queryByText(/No charge|Not invoiced/)).toBeNull();
  });

  describe('reception notes N6: the Services section says where the invoice comes from', () => {
    const services = () => within(document.getElementById('step-procedures') as HTMLElement);
    const renderServices = (user: typeof doctorUser) =>
      renderPage(<Encounter />, {
        route: '/encounters/e1?panel=procedures',
        path: '/encounters/:id',
        user,
        extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} />,
      });

    it('an open visit: the invoice goes to reception on completion, and Complete visit is right there for the doctor', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.complete).mockResolvedValue(completed({ invoice_id: 'inv1' }));
      renderServices(reader);
      await screen.findByText('Visit ENC-00001');
      expect(await services().findByText(/prepared for reception when the visit is closed/)).toBeInTheDocument();
      await user.click(services().getByRole('button', { name: 'Close visit' }));
      await user.click(screen.getByRole('button', { name: 'Confirm' }));
      await waitFor(() => expect(encountersApi.complete).toHaveBeenCalled());
    });

    it('a finished visit links its invoice from the Services section', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.get).mockResolvedValue(completed());
      vi.mocked(invoicesApi.list).mockResolvedValue({ items: [summary()], total: 1, skip: 0, take: 5 });
      renderServices(reader);
      await screen.findByText('Visit ENC-00001');
      await user.click(await services().findByRole('button', { name: 'Open invoice' }));
      expect(await screen.findByText('target /billing/invoices/inv1')).toBeInTheDocument();
    });
  });
});

/** MVP v1.17 §12 rule 27 (revised 2026-10-08, R10): a visit completed with nothing to bill — no dead *Open invoice*. */
describe('<Encounter> — rule 27: no-charge visits', () => {
  const desk = {
    ...doctorUser,
    permissions: [...doctorUser.permissions, 'invoices:read', 'invoices:create', 'invoices:update'],
    scopes: { ...doctorUser.scopes, 'invoices:read': 'all', 'invoices:create': 'all', 'invoices:update': 'all' },
  };

  beforeEach(async () => {
    await switchLanguage('en');
    sessionStorage.clear();
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(encountersApi.complete).mockReset();
    vi.mocked(patientsApi.appointments).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(intakeApi.getForEncounter).mockReset().mockResolvedValue(null);
    vi.mocked(intakeApi.getForAppointment).mockReset().mockResolvedValue(null);
    vi.mocked(invoicesApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 5 });
    vi.mocked(invoicesApi.forEncounter).mockReset();
    vi.mocked(invoicesApi.visitConsultation).mockReset().mockResolvedValue({
      visit_category: 'new_consultation', fee: '150.00', amount: '150.00', state: 'pending', invoice: null, no_charge_reason: null,
    });
    vi.mocked(invoicesApi.visitBilling).mockReset().mockResolvedValue({} as never);
    vi.mocked(invoicesApi.markNoCharge).mockReset();
  });
  afterEach(() => sessionStorage.clear());

  const completeNow = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findByText('Visit ENC-00001');
    await user.click(screen.getAllByRole('button', { name: 'Close visit' })[0]);
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    return within(await screen.findByRole('region', { name: 'Next steps' }));
  };

  it('a free follow-up: the chip names the reason, Next steps has the hint and no invoice button; the header keeps Create invoice', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.complete).mockResolvedValue(
      completed({ no_charge_reason: 'free_follow_up', billing_state: { state: 'no_charge', reason: 'free_follow_up' } })
    );
    renderVisit(desk);
    const panel = await completeNow(user);
    expect(panel.getByText('Did a procedure? Add it before leaving.')).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /invoice/i })).toBeNull();
    expect(await screen.findByText('No charge — free follow-up')).toBeInTheDocument();
    // Charging anyway stays one click away in the header; a no-charge visit is not waived again.
    expect(await screen.findByRole('button', { name: 'Create invoice' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark no charge' })).toBeNull();
  });

  it('a covered visit opened later shows "No charge — covered by plan" from its stored reason', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(completed({ no_charge_reason: 'covered_by_plan' }));
    renderVisit(desk);
    expect(await screen.findByText('No charge — covered by plan')).toBeInTheDocument();
    expect(screen.queryByTestId('next-steps')).toBeNull();
  });

  it('a visit left not invoiced: Next steps offers Create invoice; Mark no charge waives it with a required reason', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.complete).mockResolvedValue(completed({ no_charge_reason: null, billing_state: { state: 'not_invoiced', reason: null } }));
    vi.mocked(invoicesApi.markNoCharge).mockResolvedValue({
      id: 'e1', encounter_number: 'ENC-00001', no_charge_reason: 'waived', no_charge_note: 'Staff family', no_charge_by: 'u2', no_charge_at: '2026-10-08T09:00:00.000Z',
      billing_state: { state: 'no_charge', reason: 'waived' },
    });
    renderVisit(desk);
    const panel = await completeNow(user);
    expect(panel.getByRole('button', { name: 'Create invoice' })).toBeInTheDocument();
    expect(panel.queryByText('Did a procedure? Add it before leaving.')).toBeNull();
    // The visit's billing line and the consultation row (rule 35) both say so.
    expect(screen.getAllByText('Not invoiced')).toHaveLength(2);
    expect(within(screen.getByTestId('visit-consultation')).getByText('Not invoiced')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Mark no charge' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Mark this visit as no charge' }));
    await user.type(dialog.getByRole('textbox', { name: /Reason/ }), 'Staff family');
    await user.click(dialog.getByRole('button', { name: 'Mark no charge' }));
    await waitFor(() => expect(invoicesApi.markNoCharge).toHaveBeenCalledWith('e1', 'Staff family'));
    expect(await screen.findByText('No charge — waived')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark no charge' })).toBeNull();
  });

  it('a strict-mode waiver response stays pending and does not mark the visit no charge', async () => {
    const user = userEvent.setup();
    vi.mocked(encountersApi.complete).mockResolvedValue(completed({ no_charge_reason: null, billing_state: { state: 'not_invoiced', reason: null } }));
    vi.mocked(invoicesApi.markNoCharge).mockResolvedValue({
      id: 'request-1', episode_id: 'episode-1', encounter_id: 'e1', request_type: 'waiver', status: 'pending',
      reason: 'Staff family', requester_id: 'desk1', expires_at: '2026-12-08T09:00:00.000Z',
    });
    renderVisit(desk);
    await completeNow(user);
    await user.click(screen.getByRole('button', { name: 'Mark no charge' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Mark this visit as no charge' }));
    await user.type(dialog.getByRole('textbox', { name: /Reason/ }), 'Staff family');
    await user.click(dialog.getByRole('button', { name: 'Mark no charge' }));
    expect(await screen.findByText('Waiver request sent for independent approval')).toBeInTheDocument();
    expect(screen.getAllByText('Not invoiced')).toHaveLength(2);
    expect(screen.queryByText('No charge — waived')).toBeNull();
  });

  it('Mark no charge needs Invoices Update', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(completed());
    renderVisit(creator);
    await screen.findByText('Visit ENC-00001');
    expect(await screen.findByText('Not invoiced')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark no charge' })).toBeNull();
  });

  it('names the reason in Arabic', async () => {
    vi.mocked(encountersApi.get).mockResolvedValue(completed({ no_charge_reason: 'free_follow_up' }));
    await switchLanguage('ar');
    renderVisit(desk);
    expect(await screen.findByText(/متابعة مجانية/)).toBeInTheDocument();
  });
});

/**
 * 052 (MVP v1.50 §12 rules 38–39, §9 rule 28; owner decision D3a): the doctor hands the open visit's bill to the desk from
 * *Services* — *Send insurance bill* and *Send cash bill* with an insurance coverage in force, else one *Send bill* — and the visit
 * stays open; then the sent bill's chip and *Open invoice*, and *Send again* (the route already sent) when services are not on it.
 */
describe('<Encounter> — 052: send the bill while the visit is open', () => {
  const sender = {
    ...doctorUser,
    permissions: [...doctorUser.permissions, 'invoices:read', 'invoices:send'],
    scopes: { ...doctorUser.scopes, 'invoices:read': 'summary', 'invoices:send': 'own' },
  };
  const consultation: invoicesApi.VisitConsultation = { visit_category: 'new_consultation', fee: '150.00', amount: '150.00', state: 'pending', invoice: null, no_charge_reason: null };
  const billing = (over: Partial<invoicesApi.VisitBilling> = {}): invoicesApi.VisitBilling => ({
    encounter_status: 'in_progress', can_bill_insurance: false, unbilled_count: 0, bill_out_of_date: false, invoices: [], consultation, rows: {}, ...over,
  });
  const sentDraft = (over: Partial<invoicesApi.VisitBillingInvoice> = {}): invoicesApi.VisitBillingInvoice => ({
    id: 'inv5', invoice_number: null, status: 'draft', bill_as: 'cash', source: 'visit', supplementary: false, patient_balance: '172.50', insurer_balance: '0.00', collected_by: null, ...over,
  });
  const sent = (over: Partial<invoicesApi.SentBill> = {}): invoicesApi.SentBill => ({
    invoice: { ...summary({ id: 'inv5' }) } as invoicesApi.Invoice, created: true, supplementary: false, unchanged: false, cancelled: false, warnings: [], ...over,
  });
  const services = () => within(document.getElementById('step-procedures') as HTMLElement);
  const renderServices = (user: typeof doctorUser) =>
    renderPage(<Encounter />, {
      route: '/encounters/e1?panel=procedures',
      path: '/encounters/:id',
      user,
      extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} />,
    });

  beforeEach(async () => {
    await switchLanguage('en');
    sessionStorage.clear();
    vi.mocked(encountersApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(patientsApi.appointments).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
    vi.mocked(perioApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue(null);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(intakeApi.getForEncounter).mockReset().mockResolvedValue(null);
    vi.mocked(intakeApi.getForAppointment).mockReset().mockResolvedValue(null);
    vi.mocked(invoicesApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 5 });
    vi.mocked(invoicesApi.visitConsultation).mockReset().mockResolvedValue(consultation);
    vi.mocked(invoicesApi.visitBilling).mockReset().mockResolvedValue(billing());
    vi.mocked(invoicesApi.sendBill).mockReset().mockResolvedValue(sent());
  });
  afterEach(() => sessionStorage.clear());

  /**
   * #48: the pin for #46's one-line fix. `onExecutionChanged` bumps `billingVersion`, and the reason it had to is the
   * `procedureKey` in the `visitBilling` effect: a row's execution change alters neither its id, its status nor its
   * total_price, so the key does not move and the bill header would keep answering from the payload it read before the
   * change - `bill_out_of_date: false`, no *Send again*. Adding a service is *not* the pin: that changes `procedureKey`
   * and would re-read with or without the bump, which is a green that proves nothing.
   */
  it('changing a service\'s execution re-reads the bill and the header then offers Send again (#46)', async () => {
    const user = userEvent.setup();
    const procedure = {
      id: 'pr1', encounter_id: 'e1', patient_id: 'p1', service_id: 's1',
      provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
      name: 'Scaling', description: null, tooth_number: null, tooth_surface: null,
      quantity: 1, unit_price: '100.00', discount: '0.00', total_price: '100.00',
      status: 'completed', execution_progress: 'completed', treatment_plan_id: null, planned_procedure_id: null,
      updated_at: '2026-10-04T09:10:00.000Z',
    } as encountersApi.Procedure;
    vi.mocked(encountersApi.get).mockResolvedValue(detail({ procedures: [procedure] }));
    const sentPayload = () => billing({ invoices: [sentDraft()], rows: { pr1: { invoice_id: 'inv5', via_plan: false } } });
    // The answer follows the interaction, not a call ordinal: the effect can run more than once while the page settles, so
    // counting calls would pin the test to React's render timing instead of to the change under test.
    vi.mocked(invoicesApi.visitBilling).mockImplementation(async () =>
      vi.mocked(encountersApi.updateProcedure).mock.calls.length > 0 ? { ...sentPayload(), bill_out_of_date: true, unbilled_count: 1 } : sentPayload());
    vi.mocked(encountersApi.updateProcedure).mockResolvedValue({ ...procedure, execution_progress: 'partial' });

    renderServices(sender);
    await screen.findByText('Visit ENC-00001');
    await waitFor(() => expect(invoicesApi.visitBilling).toHaveBeenCalled());
    expect(services().queryByRole('button', { name: 'Send again' })).not.toBeInTheDocument();
    const readsBefore = vi.mocked(invoicesApi.visitBilling).mock.calls.length;

    await user.selectOptions(services().getByRole('combobox', { name: 'Procedure status for Scaling' }), 'partial');

    await waitFor(() => expect(encountersApi.updateProcedure).toHaveBeenCalledWith('pr1', { execution_progress: 'partial', expected_updated_at: procedure.updated_at }));
    // The row shows the saved value, so the callback ran; then the bill must be read again - which is the fix under test.
    await waitFor(() => expect(services().getByRole('combobox', { name: 'Procedure status for Scaling' })).toHaveValue('partial'));
    await waitFor(() => expect(vi.mocked(invoicesApi.visitBilling).mock.calls.length).toBeGreaterThan(readsBefore));
    expect(await services().findByRole('button', { name: 'Send again' })).toBeInTheDocument();
  });

  it('an insured patient: Send insurance bill and Send cash bill; one click sends the cash bill and the bill is read again', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.visitBilling).mockResolvedValue(billing({ can_bill_insurance: true }));
    renderServices(sender);
    await screen.findByText('Visit ENC-00001');
    expect(await services().findByRole('button', { name: 'Send insurance bill' })).toBeInTheDocument();
    expect(services().getByText(/Send the bill to reception while the visit stays open/)).toBeInTheDocument();
    await user.click(services().getByRole('button', { name: 'Send cash bill' }));
    await waitFor(() => expect(invoicesApi.sendBill).toHaveBeenCalledWith('e1', 'cash'));
    expect(await screen.findByText('Bill sent to reception')).toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(invoicesApi.visitBilling).mock.calls.length).toBeGreaterThanOrEqual(2));
    // The visit stays open: it is never completed by a send.
    expect(encountersApi.complete).not.toHaveBeenCalled();
    expect(services().getByRole('button', { name: 'Close visit' })).toBeInTheDocument();
  });

  it('a plan without billing: the Send bill control is disabled and says why instead of vanishing (#47)', async () => {
    // The session carries the pair in `withheld_permissions` and not in `permissions`, which is what the server sends when
    // the plan removes it. The control must still be there, disabled, with the reason beside it.
    const withoutBilling = {
      ...sender,
      permissions: sender.permissions.filter((p) => p !== 'invoices:send'),
      withheld_permissions: ['invoices:send'],
    } as typeof sender;
    renderServices(withoutBilling);
    await screen.findByText('Visit ENC-00001');
    const control = await services().findByTestId('bill-not-in-plan');
    expect(within(control).getByRole('button', { name: 'Send bill' })).toBeDisabled();
    expect(within(control).getByText('Not included in your clinic plan')).toBeInTheDocument();
    expect(invoicesApi.sendBill).not.toHaveBeenCalled();
  });

  it('a patient without insurance in force: one Send bill (coverage, billed as cash by the rule)', async () => {
    const user = userEvent.setup();
    renderServices(sender);
    await screen.findByText('Visit ENC-00001');
    await user.click(await services().findByRole('button', { name: 'Send bill' }));
    await waitFor(() => expect(invoicesApi.sendBill).toHaveBeenCalledWith('e1', 'coverage'));
    expect(services().queryByRole('button', { name: 'Send insurance bill' })).toBeNull();
  });

  it('after sending: the chip and Open invoice; Send again with the services not on the bill, by the route already sent', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.visitBilling).mockResolvedValue(billing({ invoices: [sentDraft()], unbilled_count: 1, bill_out_of_date: true }));
    renderServices(sender);
    await screen.findByText('Visit ENC-00001');
    expect(await services().findByText('Cash bill sent — Draft')).toBeInTheDocument();
    expect(services().getByText('Services not on the bill: 1 — send again so reception collects them.')).toBeInTheDocument();
    expect(services().queryByRole('button', { name: 'Send cash bill' })).toBeNull();
    await user.click(services().getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(invoicesApi.sendBill).toHaveBeenCalledWith('e1', 'cash'));
    await user.click(services().getByRole('button', { name: 'Open invoice' }));
    expect(await screen.findByText('target /billing/invoices/inv5')).toBeInTheDocument();
  });

  it('nothing to bill: the server\'s reason is shown and nothing changes', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.sendBill).mockRejectedValue(makeApiError(409, 'Nothing to bill: a free follow-up with no service to charge'));
    renderServices(sender);
    await screen.findByText('Visit ENC-00001');
    await user.click(await services().findByRole('button', { name: 'Send bill' }));
    expect(await screen.findByText('Nothing to bill: a free follow-up with no service to charge')).toBeInTheDocument();
  });

  it('without Invoices Send (a reader) there is no Send button: the invoice is prepared when the visit is closed', async () => {
    renderServices(reader);
    await screen.findByText('Visit ENC-00001');
    expect(await services().findByText(/prepared for reception when the visit is closed/)).toBeInTheDocument();
    expect(services().queryByRole('button', { name: /Send/ })).toBeNull();
  });

  it('reads in Arabic', async () => {
    vi.mocked(invoicesApi.visitBilling).mockResolvedValue(billing({ can_bill_insurance: true }));
    await switchLanguage('ar');
    renderServices(sender);
    // The page loads first (the services step appears once the visit is read).
    await waitFor(() => expect(document.getElementById('step-procedures')).not.toBeNull());
    expect(await services().findByRole('button', { name: 'إرسال فاتورة التأمين' })).toBeInTheDocument();
    expect(services().getByRole('button', { name: 'إرسال فاتورة نقدية' })).toBeInTheDocument();
  });
});
