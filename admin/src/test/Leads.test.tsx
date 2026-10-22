import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import Leads from '../pages/Leads';
import LeadNew from '../pages/LeadNew';
import Lead from '../pages/Lead';
import TenantCreate from '../pages/TenantCreate';
import * as leadsApi from '../api/leads';
import * as registryApi from '../api/registry';
import * as plansApi from '../api/plans';
import type { LeadDetail, LeadRow } from '../api/leads';

vi.mock('../api/leads', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/leads')>();
  return {
    ...original, list: vi.fn(), exportCsv: vi.fn(), match: vi.fn(), due: vi.fn(), create: vi.fn(), get: vi.fn(), update: vi.fn(), addEvent: vi.fn(), addRequest: vi.fn(),
    addDemo: vi.fn(), updateDemo: vi.fn(), merge: vi.fn(), erase: vi.fn(),
  };
});
vi.mock('../api/registry');
vi.mock('../api/plans');

const row = (id: string, over: Partial<LeadRow> = {}): LeadRow => ({
  id, source: 'manual', status: 'new', name: `Dr ${id}`, clinic_name: `Clinic ${id}`, email: `${id}@example.test`, phone: null, phone_e164: null, country: 'SA', language: 'en',
  specialty: null, requested_specialty_text: null, plan_interest: null, assigned_to: null, assigned_name: null, organization_id: null, review_flag: false, erased: false,
  last_activity_at: '2026-10-10T10:00:00.000Z', created_at: '2026-10-01T10:00:00.000Z', ...over,
});

const detail = (id: string, over: Partial<LeadDetail> = {}): LeadDetail => ({
  ...row(id), lost_reason: null, role: null, city: 'Riyadh', branches: null, staff_size: null,
  consents: { contact: { at: '2026-10-02T10:00:00.000Z', withdrawn_at: null }, marketing: { at: null, withdrawn_at: null }, progress: { at: null, withdrawn_at: null }, text_version: 'v1' },
  lawful_basis: 'own_request', contact_origin: 'Dental fair', entered_by_name: 'Olivia Owner', utm: null, first_touch: null, merged_into_id: null, erased_at: null, notes: null,
  events: [{ id: 'e1', kind: 'created', payload: {}, admin_name: 'Olivia Owner', created_at: '2026-10-01T10:00:00.000Z' }],
  requests: [], demos: [], ...over,
}) as LeadDetail;

const support = { ...owner, id: 's-1', role: 'platform_support' as const };
const viewer = { ...owner, id: 'v-1', role: 'platform_viewer' as const };
const page = (items: LeadRow[]) => ({ items, total: items.length, page: 1, page_size: 25 });

/** 028 T099 (§26 G5–G13): the lead book - list and filters, the manual entry with the live duplicate check, one lead. */
describe('<Leads>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(leadsApi.list).mockResolvedValue(page([row('a', { review_flag: true }), row('b', { status: 'won', assigned_name: 'Sam Support' })]));
    vi.mocked(leadsApi.due).mockResolvedValue([]);
    vi.mocked(registryApi.specialties).mockResolvedValue([]);
  });

  it('lists the leads with status, review flag and assignment', async () => {
    renderPage(<Leads />);
    const a = await screen.findByTestId('lead-a');
    expect(within(a).getByText('Review')).toBeInTheDocument();
    expect(within(a).getByText('New')).toBeInTheDocument();
    expect(within(screen.getByTestId('lead-b')).getByText('Won')).toBeInTheDocument();
    expect(within(screen.getByTestId('lead-b')).getByText('Sam Support')).toBeInTheDocument();
  });

  it('counts one lead in the singular (walk 2026-10-22: "1 leads")', async () => {
    vi.mocked(leadsApi.list).mockResolvedValue(page([row('a')]));
    renderPage(<Leads />);
    expect(await screen.findByText('1 lead')).toBeInTheDocument();
  });

  it('keeps the filters in the address and asks the book with them', async () => {
    renderPage(<Leads />, { route: '/leads?status=won&assigned=me&review=true', path: '/leads' });
    await waitFor(() => expect(leadsApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'won', assigned: 'me', review: true })));
  });

  it('warns about leads that will be anonymised within 30 days', async () => {
    vi.mocked(leadsApi.due).mockResolvedValue([{ id: 'x', name: 'Soon Gone', clinic_name: null, last_activity_at: '2024-10-20T00:00:00.000Z', due_at: '2026-10-25T00:00:00.000Z' }]);
    renderPage(<Leads />);
    const notice = await screen.findByTestId('due-notice');
    expect(within(notice).getByText(/1 lead\(s\) will be anonymised/)).toBeInTheDocument();
    expect(within(notice).getByRole('link', { name: 'Soon Gone' })).toHaveAttribute('href', '/leads/x');
  });

  it('shows Export to owners only and New lead to those who may write', async () => {
    const { unmount } = renderPage(<Leads />);
    await screen.findByTestId('lead-a');
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New lead' })).toBeInTheDocument();
    unmount();
    renderPage(<Leads />, { admin: support });
    await screen.findByTestId('lead-a');
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
    expect(screen.getByRole('button', { name: 'New lead' })).toBeInTheDocument();
  });

  it('hides New lead and Export from a viewer', async () => {
    renderPage(<Leads />, { admin: viewer });
    await screen.findByTestId('lead-a');
    expect(screen.queryByRole('button', { name: 'New lead' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
  });

  it('exports the current view as CSV', async () => {
    vi.mocked(leadsApi.exportCsv).mockResolvedValue(new Blob(['id'], { type: 'text/csv' }));
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    renderPage(<Leads />, { route: '/leads?source=referral', path: '/leads' });
    await screen.findByTestId('lead-a');
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(leadsApi.exportCsv).toHaveBeenCalledWith(expect.objectContaining({ source: 'referral' })));
  });

  it('shows an Arabic page', async () => {
    await switchLanguage('ar');
    renderPage(<Leads />);
    expect(await screen.findByText('العملاء المحتملون')).toBeInTheDocument();
    expect(within(screen.getByTestId('lead-b')).getByText('تم الكسب')).toBeInTheDocument();
  });
});

describe('<LeadNew>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(registryApi.specialties).mockResolvedValue([]);
    vi.mocked(leadsApi.match).mockResolvedValue(null);
  });

  it('offers the existing lead while the e-mail is typed, and saves anyway when asked', async () => {
    vi.mocked(leadsApi.match).mockResolvedValue({ id: 'known', name: 'Dr Known', clinic_name: null, status: 'contacted', source: 'manual', matched_on: 'email' });
    vi.mocked(leadsApi.create).mockResolvedValue({ lead: detail('known'), matched: true });
    renderPage(<LeadNew />, { extraRoutes: <Route path="/leads/:id" element={<div>lead page</div>} /> });
    await userEvent.type(screen.getByLabelText('E-mail'), 'known@example.test');
    const warning = await screen.findByTestId('lead-match');
    expect(within(warning).getByRole('link', { name: 'Dr Known' })).toHaveAttribute('href', '/leads/known');
    expect(leadsApi.match).toHaveBeenLastCalledWith({ email: 'known@example.test', phone: undefined, country: 'SA' });
    await userEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
    expect(await screen.findByText('lead page')).toBeInTheDocument();
  });

  it('saves with the lawful basis, origin and consents with their wording version', async () => {
    vi.mocked(leadsApi.create).mockResolvedValue({ lead: detail('new1'), matched: false });
    renderPage(<LeadNew />, { extraRoutes: <Route path="/leads/:id" element={<div>lead page</div>} /> });
    await userEvent.type(screen.getByLabelText('Name'), 'Dr Salma');
    await userEvent.type(screen.getByLabelText('Phone'), '0501234567');
    await userEvent.type(screen.getByLabelText('Where the contact came from'), 'Dental fair');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Contact us' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Progress notices' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(leadsApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'manual', lawful_basis: 'own_request', contact_origin: 'Dental fair',
          contact: expect.objectContaining({ name: 'Dr Salma', phone: '0501234567', country: 'SA', language: 'ar' }),
          consents: { contact: true, marketing: false, progress: true, text_version: 'console-v1' },
        })
      )
    );
    expect(await screen.findByText('lead page')).toBeInTheDocument();
  });
});

describe('<Lead>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(registryApi.specialties).mockResolvedValue([]);
    vi.mocked(leadsApi.get).mockResolvedValue(detail('l1', { phone: '0501234567', phone_e164: '+966501234567' }));
    vi.mocked(leadsApi.update).mockResolvedValue(detail('l1'));
    vi.mocked(leadsApi.list).mockResolvedValue(page([row('other')]));
  });
  const open = (admin = owner) => renderPage(<Lead />, { route: '/leads/l1', path: '/leads/:id', admin, extraRoutes: <Route path="/tenants/new" element={<TenantCreate />} /> });

  it('shows the contact with a WhatsApp link, the basis and the consents', async () => {
    open();
    expect(await screen.findByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', 'https://wa.me/966501234567');
    expect(screen.getByText('Dental fair')).toBeInTheDocument();
    const consents = screen.getByTestId('lead-consents');
    expect(within(consents).getByText(/Given/)).toBeInTheDocument();
    expect(within(consents).getAllByText('Not given')).toHaveLength(2);
    expect(screen.getByText('Consent wording version: v1')).toBeInTheDocument();
  });

  it('moves the status forward and asks for a reason before marking lost', async () => {
    open();
    const stepper = await screen.findByTestId('lead-stepper');
    expect(within(stepper).queryByRole('button', { name: 'New' })).toBeNull();
    await userEvent.click(within(stepper).getByRole('button', { name: 'Mark qualified' }));
    await waitFor(() => expect(leadsApi.update).toHaveBeenCalledWith('l1', { status: 'qualified' }));
    await userEvent.click(within(stepper).getByRole('button', { name: 'Mark lost' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Chose a competitor');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark lost' }));
    await waitFor(() => expect(leadsApi.update).toHaveBeenCalledWith('l1', { status: 'lost', lost_reason: 'Chose a competitor' }));
  });

  it('assigns the lead to the signed-in operator and withdraws a consent', async () => {
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Assign to me' }));
    await waitFor(() => expect(leadsApi.update).toHaveBeenCalledWith('l1', { assigned_to: owner.id }));
    await userEvent.click(within(screen.getByTestId('lead-consents')).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(leadsApi.update).toHaveBeenCalledWith('l1', { withdraw_consent: ['contact'] }));
  });

  it('adds a note to the timeline', async () => {
    vi.mocked(leadsApi.addEvent).mockResolvedValue();
    open();
    await userEvent.type(await screen.findByLabelText('Text'), 'Call back Sunday');
    await userEvent.click(screen.getByRole('button', { name: 'Add to timeline' }));
    await waitFor(() => expect(leadsApi.addEvent).toHaveBeenCalledWith('l1', 'note', 'Call back Sunday'));
  });

  it('opens the create-clinic form pre-filled and passes the lead id on', async () => {
    vi.mocked(leadsApi.get).mockResolvedValue(detail('l1', { name: 'Salma Hassan', clinic_name: 'Salma Dental', email: 'salma@example.test', country: 'AE', language: 'en' }));
    vi.mocked(plansApi.list).mockResolvedValue([]);
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Create clinic' }));
    expect(await screen.findByTestId('from-lead')).toHaveTextContent('Salma Hassan');
    expect(screen.getByLabelText(/Name \(English\)/)).toHaveValue('Salma Dental');
    expect(screen.getByLabelText(/E-mail/i)).toHaveValue('salma@example.test');
  });

  it('merges another lead into this one', async () => {
    vi.mocked(leadsApi.merge).mockResolvedValue(detail('l1'));
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Merge' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('option', { name: /Dr other/ })).toBeInTheDocument());
    await userEvent.selectOptions(within(dialog).getByLabelText('Lead to merge in'), 'other');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(leadsApi.merge).toHaveBeenCalledWith('l1', 'other'));
  });

  it('erases for owners with a reason; support has no Erase button', async () => {
    vi.mocked(leadsApi.erase).mockResolvedValue();
    const { unmount } = open();
    await userEvent.click(await screen.findByRole('button', { name: 'Erase' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Asked to be forgotten');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Erase' }));
    await waitFor(() => expect(leadsApi.erase).toHaveBeenCalledWith('l1', 'Asked to be forgotten'));
    unmount();
    open(support);
    await screen.findByRole('button', { name: 'Merge' });
    expect(screen.queryByRole('button', { name: 'Erase' })).toBeNull();
  });

  it('shows an erased lead read-only', async () => {
    vi.mocked(leadsApi.get).mockResolvedValue(detail('l1', { name: null, clinic_name: null, email: null, phone: null, phone_e164: null, erased_at: '2026-10-10T10:00:00.000Z' }));
    open();
    expect(await screen.findByText(/This lead was erased/)).toBeInTheDocument();
    expect(screen.queryByTestId('lead-stepper')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erase' })).toBeNull();
  });

  it('hides every editor from a viewer', async () => {
    open(viewer);
    await screen.findByText('Dental fair');
    expect(screen.queryByTestId('lead-stepper')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Assign to me' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add to timeline' })).toBeNull();
  });
});
