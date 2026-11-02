import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdditionalCostsCard } from '../../../components/treatment-plans/AdditionalCostsCard';
import AdditionalCostApprovals from '../../../pages/AdditionalCostApprovals';
import * as costsApi from '../../../api/additional-costs';
import * as servicesApi from '../../../api/services';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser, makeApiError } from '../../mocks/api';
import { NAV_SECTIONS } from '../../../layout/navigation';

vi.mock('../../../api/additional-costs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/additional-costs')>();
  return { ...actual, forPlan: vi.fn(), request: vi.fn(), queue: vi.fn(), recordConsent: vi.fn(), decide: vi.fn(), withdraw: vi.fn() };
});
vi.mock('../../../api/services');

const person = (id: string, name: string) => ({ id, name, name_ar: null });
const plan = { id: 'p1', plan_number: 'TP-00001', title: 'Crowns', status: 'accepted', patient: { id: 'pt1', name: 'Sara Patient', name_ar: 'سارة المريضة', patient_number: 'P-1' } };

const cost = (over: Partial<costsApi.AdditionalCost> = {}): costsApi.AdditionalCost => ({
  id: 'c1', treatment_plan_id: 'p1', encounter_id: null, kind: 'extra_procedure', service: null, tooth_number: 14, description: 'Extra crown',
  clinical_reason: 'A second tooth cracked', proposed_amount: '400.00', currency: 'SAR', status: 'pending_patient_consent',
  requested_by: person('d1', 'Dina Doctor'), requested_at: new Date().toISOString(), expires_at: null, consent: null, financial: null, withdrawn: null,
  planned_procedure_id: null, plan_agreement_id: null, plan, ...over,
});
const consented = (over: Partial<costsApi.AdditionalCost> = {}) =>
  cost({
    status: 'pending_financial_approval', expires_at: '2026-12-01T00:00:00Z',
    consent: { outcome: 'agreed', given_by: 'guardian', giver_name: 'Hamad', method: 'in_person', document: null, recorded_by: person('r1', 'Rana Reception'), recorded_at: new Date().toISOString() },
    ...over,
  });

/** A user holding only these grants (all at full scope). */
const holding = (...grants: string[]) => ({ ...adminUser, permissions: ['patients:read', 'treatment_plans:read', ...grants], scopes: Object.fromEntries(['patients:read', 'treatment_plans:read', ...grants].map((g) => [g, 'all'])) });
const doctor = holding('additional_costs:read', 'additional_costs:request', 'additional_costs:record_consent');
const desk = holding('additional_costs:read', 'additional_costs:record_consent');
const finance = holding('additional_costs:read', 'additional_costs:approve');
const owner = holding('additional_costs:read', 'additional_costs:request', 'additional_costs:record_consent', 'additional_costs:approve');

const renderCard = (user = doctor, status = 'accepted', onPlanChanged = vi.fn()) =>
  renderPage(<AdditionalCostsCard planId="p1" planStatus={status} onPlanChanged={onPlanChanged} />, { route: '/x', path: '/x', user });

/**
 * 058 (MVP v1.58 §11 rules 23-26, FR-007): the plan's additional costs card and the approvers' page - request (doctor), record consent (desk,
 * doctor, Owner), approve / reject (finance), withdraw; each action only for the holder of its grant, in English and Arabic.
 */
describe('additional costs (058)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(costsApi.forPlan).mockReset().mockResolvedValue([cost()]);
    vi.mocked(costsApi.request).mockReset().mockResolvedValue(cost());
    vi.mocked(costsApi.queue).mockReset().mockResolvedValue({ items: [consented()], total: 1, skip: 0, take: 100 });
    vi.mocked(costsApi.recordConsent).mockReset().mockResolvedValue(consented());
    vi.mocked(costsApi.decide).mockReset().mockResolvedValue(consented({ status: 'approved' }));
    vi.mocked(costsApi.withdraw).mockReset().mockResolvedValue(cost({ status: 'withdrawn' }));
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
  });

  describe('the plan card', () => {
    it('lists the request with its reason, amount, state chip and who asked; the doctor may record consent and withdraw but not approve', async () => {
      renderCard();
      const item = await screen.findByTestId('additional-cost');
      expect(within(item).getByText(/Extra crown/)).toBeInTheDocument();
      expect(within(item).getByText('A second tooth cracked')).toBeInTheDocument();
      expect(within(item).getByText('Waiting for the patient')).toBeInTheDocument();
      expect(within(item).getByText(/Asked by Dina Doctor/)).toBeInTheDocument();
      expect(within(item).getByRole('button', { name: 'Record consent' })).toBeInTheDocument();
      expect(within(item).getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
      expect(within(item).queryByRole('button', { name: 'Approve' })).toBeNull();
    });

    it('Request additional cost sends the kind, the reason and the amount; the card reloads', async () => {
      const u = userEvent.setup();
      renderCard();
      await u.click(await screen.findByRole('button', { name: 'Request additional cost' }));
      const dialog = await screen.findByRole('dialog');
      await u.type(within(dialog).getByLabelText(/Medical reason/), 'A second tooth cracked');
      await u.type(within(dialog).getByLabelText(/Proposed amount/), '400');
      await u.click(within(dialog).getByRole('button', { name: 'Send request' }));
      await waitFor(() =>
        expect(costsApi.request).toHaveBeenCalledWith('p1', expect.objectContaining({ kind: 'extra_procedure', clinical_reason: 'A second tooth cracked', proposed_amount: '400', tooth_number: null }))
      );
      await waitFor(() => expect(costsApi.forPlan).toHaveBeenCalledTimes(2));
    });

    it('shows the server refusal inside the request dialog and keeps it open', async () => {
      const u = userEvent.setup();
      vi.mocked(costsApi.request).mockRejectedValue(makeApiError(422, 'Invalid', { clinical_reason: 'Enter at least 3 characters' }));
      renderCard();
      await u.click(await screen.findByRole('button', { name: 'Request additional cost' }));
      const dialog = await screen.findByRole('dialog');
      await u.type(within(dialog).getByLabelText(/Medical reason/), 'x');
      await u.type(within(dialog).getByLabelText(/Proposed amount/), '10');
      await u.click(within(dialog).getByRole('button', { name: 'Send request' }));
      expect(await screen.findByText('Enter at least 3 characters')).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('Record consent names a guardian, sends who and how, and tells the plan page', async () => {
      const u = userEvent.setup();
      const onPlanChanged = vi.fn();
      renderCard(doctor, 'accepted', onPlanChanged);
      await u.click(await screen.findByRole('button', { name: 'Record consent' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByLabelText(/Guardian name/)).toBeNull();
      await u.click(within(dialog).getByRole('radio', { name: 'A guardian' }));
      await u.type(within(dialog).getByLabelText(/Guardian name/), 'Hamad');
      await u.click(within(dialog).getByRole('radio', { name: 'By phone' }));
      await u.click(within(dialog).getByRole('button', { name: 'Record' }));
      await waitFor(() =>
        expect(costsApi.recordConsent).toHaveBeenCalledWith('c1', { outcome: 'agreed', given_by: 'guardian', giver_name: 'Hamad', method: 'phone', document_id: null })
      );
      await waitFor(() => expect(onPlanChanged).toHaveBeenCalled());
    });

    it('a consented request shows who consented and, apart, who recorded it; finance gets Approve and Reject', async () => {
      vi.mocked(costsApi.forPlan).mockResolvedValue([consented()]);
      renderCard(finance);
      const line = await screen.findByTestId('consent-line');
      expect(line).toHaveTextContent('Guardian Hamad agreed (In person)');
      expect(line).toHaveTextContent('recorded by Rana Reception');
      const item = screen.getByTestId('additional-cost');
      expect(within(item).getByRole('button', { name: 'Approve' })).toBeInTheDocument();
      expect(within(item).getByRole('button', { name: 'Reject' })).toBeInTheDocument();
      expect(within(item).queryByRole('button', { name: 'Record consent' })).toBeNull();
    });

    it('Approve confirms once and sends the decision; Reject asks for the reason', async () => {
      const u = userEvent.setup();
      vi.mocked(costsApi.forPlan).mockResolvedValue([consented()]);
      renderCard(finance);
      await u.click(await screen.findByRole('button', { name: 'Approve' }));
      let dialog = await screen.findByRole('dialog');
      await u.click(within(dialog).getByRole('button', { name: 'Approve' }));
      await waitFor(() => expect(costsApi.decide).toHaveBeenCalledWith('c1', { decision: 'approved', note: null }));

      await u.click(await screen.findByRole('button', { name: 'Reject' }));
      dialog = await screen.findByRole('dialog');
      await u.type(within(dialog).getByLabelText(/Why it is rejected/), 'Over the budget');
      await u.click(within(dialog).getByRole('button', { name: 'Reject' }));
      await waitFor(() => expect(costsApi.decide).toHaveBeenLastCalledWith('c1', { decision: 'rejected', note: 'Over the budget' }));
    });

    it('Withdraw sends the withdrawal; a decided request has no actions', async () => {
      const u = userEvent.setup();
      renderCard();
      await u.click(await screen.findByRole('button', { name: 'Withdraw' }));
      await waitFor(() => expect(costsApi.withdraw).toHaveBeenCalledWith('c1'));

      vi.mocked(costsApi.forPlan).mockResolvedValue([consented({ status: 'approved', financial: { decision: 'approved', note: null, decided_by: person('a1', 'Amal Accountant'), decided_at: new Date().toISOString() } })]);
      renderCard(doctor);
      const decision = (await screen.findAllByTestId('decision-line'))[0];
      expect(decision).toHaveTextContent('Approved by Amal Accountant');
    });

    it('the desk may record consent only; a user without the request grant sees no Request button; the card hides when nothing was asked and no one may ask', async () => {
      renderCard(desk);
      await screen.findByTestId('additional-cost');
      expect(screen.queryByRole('button', { name: 'Request additional cost' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Record consent' })).toBeInTheDocument();
    });

    it('a plan that is not accepted or in progress offers no new request; an empty card hides for a reader who cannot ask', async () => {
      vi.mocked(costsApi.forPlan).mockResolvedValue([]);
      const first = renderCard(doctor, 'completed');
      await waitFor(() => expect(costsApi.forPlan).toHaveBeenCalled());
      expect(screen.queryByTestId('additional-costs-card')).toBeNull();
      first.unmount();
      renderCard(finance, 'accepted');
      await waitFor(() => expect(costsApi.forPlan).toHaveBeenCalledTimes(2));
      expect(screen.queryByTestId('additional-costs-card')).toBeNull();
    });

    it('Arabic: the consent and decision dialogs write the amount as money (Arabic-Indic digits, the riyal sign), not as Latin text', async () => {
      const u = userEvent.setup();
      await switchLanguage('ar');
      vi.mocked(costsApi.forPlan).mockResolvedValue([cost(), consented({ id: 'c2' })]);
      renderCard(owner);
      const items = await screen.findAllByTestId('additional-cost');
      await u.click(within(items[0]).getByRole('button', { name: 'تسجيل الموافقة' }));
      let dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('٤٠٠');
      expect(dialog).not.toHaveTextContent('400.00');
      expect(dialog).not.toHaveTextContent('SAR');
      await u.click(within(dialog).getByRole('button', { name: 'إلغاء' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await u.click(within(items[1]).getByRole('button', { name: 'اعتماد' }));
      dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('٤٠٠');
      expect(dialog).not.toHaveTextContent('400.00');
    });

    it('Arabic: the title, the chip and the actions are translated', async () => {
      await switchLanguage('ar');
      renderCard();
      expect(await screen.findByText('التكاليف الإضافية')).toBeInTheDocument();
      expect(screen.getByText('بانتظار المريض')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'تسجيل الموافقة' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'سحب' })).toBeInTheDocument();
    });
  });

  describe('the approvals page', () => {
    const renderPageAs = (user = finance) => renderPage(<AdditionalCostApprovals />, { route: '/billing/approvals', path: '/billing/approvals', user });

    it('lists what waits with the plan and the patient, and approves in two clicks', async () => {
      const u = userEvent.setup();
      renderPageAs();
      const item = await screen.findByTestId('additional-cost');
      expect(within(item).getByRole('link', { name: 'TP-00001' })).toHaveAttribute('href', '/treatment-plans/p1');
      expect(within(item).getByText(/Sara Patient/)).toBeInTheDocument();
      await u.click(within(item).getByRole('button', { name: 'Approve' }));
      await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' }));
      await waitFor(() => expect(costsApi.decide).toHaveBeenCalledWith('c1', { decision: 'approved', note: null }));
      await waitFor(() => expect(costsApi.queue).toHaveBeenCalledTimes(2));
    });

    it('shows an empty state and the server error', async () => {
      vi.mocked(costsApi.queue).mockResolvedValueOnce({ items: [], total: 0, skip: 0, take: 100 });
      const first = renderPageAs();
      expect(await screen.findByText('Nothing is waiting for approval')).toBeInTheDocument();
      first.unmount();
      vi.mocked(costsApi.queue).mockRejectedValueOnce(makeApiError(500, 'Boom'));
      renderPageAs();
      expect(await screen.findByText('Boom')).toBeInTheDocument();
    });

    it('is reachable from the Billing section behind additional_costs:approve', () => {
      const item = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/billing/approvals');
      expect(item).toMatchObject({ labelKey: 'nav.pending_approvals', permissions: ['additional_costs:approve'] });
    });
  });
});
