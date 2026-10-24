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
import { doctorUser } from '../mocks/api';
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
  return { ...actual, get: vi.fn(), update: vi.fn(), updateFollowUp: vi.fn(), complete: vi.fn(), cancel: vi.fn(), reopen: vi.fn(), findingSuggestions: vi.fn(async () => []) };
});
vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  return { ...actual, get: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, appointments: vi.fn() };
});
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

const renderVisit = (user: typeof doctorUser) =>
  renderPage(<Encounter />, {
    route: '/encounters/e1',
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
    await user.click(screen.getAllByRole('button', { name: 'Complete visit' })[0]);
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
      expect(await services().findByText(/prepared for reception when the visit is completed/)).toBeInTheDocument();
      await user.click(services().getByRole('button', { name: 'Complete visit' }));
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
    vi.mocked(invoicesApi.markNoCharge).mockReset();
  });
  afterEach(() => sessionStorage.clear());

  const completeNow = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findByText('Visit ENC-00001');
    await user.click(screen.getAllByRole('button', { name: 'Complete visit' })[0]);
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
    expect(await screen.findByText('بدون رسوم — متابعة مجانية')).toBeInTheDocument();
  });
});
