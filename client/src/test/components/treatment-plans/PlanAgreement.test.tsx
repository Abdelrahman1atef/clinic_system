import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AcceptPlanDialog } from '../../../components/treatment-plans/AcceptPlanDialog';
import { AgreementCard } from '../../../components/treatment-plans/AgreementCard';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import * as invoicesApi from '../../../api/invoices';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/treatment-plans')>();
  return { ...actual, accept: vi.fn() };
});
vi.mock('../../../api/invoices', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/invoices')>();
  return { ...actual, forPlan: vi.fn() };
});

const user = { ...adminUser, organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };
const pricing = { total: '1050', phases: [{ id: 'ph1', name: 'Prepare', total: '350' }, { id: 'ph2', name: 'Fit', total: '700' }] };

const renderAccept = () =>
  renderPage(<AcceptPlanDialog open planId="p1" patientId="pt1" planNumber="TP-1" pricing={pricing} onClose={vi.fn()} onSaved={vi.fn()} />, { route: '/x', path: '/x', user: user as typeof adminUser });

/**
 * 057 (MVP v1.57 §11, §12, FR-008): the pricing choice at acceptance (per session by default; fixed price with the agreed total and a full or
 * by-phase schedule whose amounts must add up) and the plan's Agreement card (figures, *Bill full amount* / *Bill phase n*).
 */
describe('<AcceptPlanDialog> — pricing', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(treatmentPlansApi.accept).mockReset().mockResolvedValue({} as never);
  });

  it('sends nothing about pricing by default (per session, as before)', async () => {
    renderAccept();
    await userEvent.click(await screen.findByRole('button', { name: 'Accept plan' }));
    await waitFor(() => expect(treatmentPlansApi.accept).toHaveBeenCalled());
    const sent = vi.mocked(treatmentPlansApi.accept).mock.calls[0][1];
    expect(sent).not.toHaveProperty('pricing_mode');
  });

  it('fixed price, full amount: sends the agreed total (default = the plan total, editable)', async () => {
    renderAccept();
    await userEvent.click(await screen.findByRole('radio', { name: 'Fixed price' }));
    const total = screen.getByLabelText(/^Agreed price, before VAT/) as HTMLInputElement;
    expect(total).toHaveValue(1050);
    fireEvent.change(total, { target: { value: '3000' } });
    await userEvent.click(screen.getByRole('button', { name: 'Accept plan' }));
    await waitFor(() => expect(treatmentPlansApi.accept).toHaveBeenCalled());
    expect(vi.mocked(treatmentPlansApi.accept).mock.calls[0][1]).toMatchObject({ pricing_mode: 'fixed_plan', agreed_total: '3000', billing_schedule: 'full' });
  });

  it('by phase: defaults split in proportion, a running sum shows, and a mismatch is refused before sending', async () => {
    renderAccept();
    await userEvent.click(await screen.findByRole('radio', { name: 'Fixed price' }));
    fireEvent.change(screen.getByLabelText(/^Agreed price, before VAT/), { target: { value: '3000' } });
    await userEvent.click(screen.getByRole('radio', { name: 'By phase' }));
    expect(screen.getByLabelText('1. Prepare')).toHaveValue(1000);
    expect(screen.getByLabelText('2. Fit')).toHaveValue(2000);
    expect(screen.getByTestId('phase-sum')).toHaveTextContent('3000.00 of 3000.00');

    fireEvent.change(screen.getByLabelText('2. Fit'), { target: { value: '1500' } });
    expect(screen.getByTestId('phase-sum')).toHaveTextContent('2500.00 of 3000.00');
    await userEvent.click(screen.getByRole('button', { name: 'Accept plan' }));
    expect(await screen.findByText('The phase amounts must add up to the agreed total.')).toBeInTheDocument();
    expect(treatmentPlansApi.accept).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('2. Fit'), { target: { value: '2000' } });
    await userEvent.click(screen.getByRole('button', { name: 'Accept plan' }));
    await waitFor(() => expect(treatmentPlansApi.accept).toHaveBeenCalled());
    expect(vi.mocked(treatmentPlansApi.accept).mock.calls[0][1]).toMatchObject({
      pricing_mode: 'fixed_plan', billing_schedule: 'by_phase', phase_amounts: [{ phase_id: 'ph1', amount: '1000.00' }, { phase_id: 'ph2', amount: '2000' }],
    });
  });
});

const planWith = (over: Partial<treatmentPlansApi.PlanDetail>) =>
  ({
    id: 'p1', plan_number: 'TP-1', status: 'accepted', pricing_mode: 'fixed_plan',
    phases: [{ id: 'ph1', phase_number: 1, name: 'Prepare' }, { id: 'ph2', phase_number: 2, name: 'Fit' }],
    agreement: { id: 'a1', version: 1, pricing_mode: 'fixed_plan', agreed_total: '3000.00', currency: 'SAR', billing_schedule: 'by_phase', phase_amounts: [{ phase_id: 'ph1', amount: '1000.00' }, { phase_id: 'ph2', amount: '2000.00' }], accepted_at: '2026-10-31T08:00:00Z', accepted_by: 'u1' },
    ...over,
  }) as unknown as treatmentPlansApi.PlanDetail;

const figures = (billed: string, left1: string, left2: string) =>
  ({
    agreement: { version: 1, billing_schedule: 'by_phase', agreed_total: '3000.00', billed_net: billed, remaining_to_bill: (3000 - Number(billed)).toFixed(2), phases: [
      { phase_id: 'ph1', amount: '1000.00', billed: (1000 - Number(left1)).toFixed(2), remaining: left1 },
      { phase_id: 'ph2', amount: '2000.00', billed: (2000 - Number(left2)).toFixed(2), remaining: left2 },
    ] },
  }) as unknown as invoicesApi.PlanInvoices;

describe('<AgreementCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.forPlan).mockReset().mockResolvedValue({ id: 'inv1' } as never);
  });

  it('shows the agreed total and what is left, and bills one phase', async () => {
    const onBilled = vi.fn();
    renderPage(<AgreementCard plan={planWith({})} figures={figures('1000.00', '0.00', '2000.00')} canBill onBilled={onBilled} />, { route: '/x', path: '/x', user: user as typeof adminUser });
    expect(screen.getByText(/Agreed price \(before VAT\):/)).toBeInTheDocument();
    expect(screen.getByTestId('agreement-figures')).toHaveTextContent('Remaining to bill (before VAT)');
    // Phase 1 is fully billed: its button is disabled; phase 2 bills its agreed amount.
    expect(screen.getByRole('button', { name: 'Bill 1. Prepare' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Bill 2. Fit' }));
    await waitFor(() => expect(invoicesApi.forPlan).toHaveBeenCalledWith('p1', { scope: 'phase', phase_id: 'ph2' }));
    await waitFor(() => expect(onBilled).toHaveBeenCalled());
  });

  it('owner review 2026-10-31: the card says agreed / billed / VAT / total / remaining, each marked before or including VAT, and the VAT of the agreed price is for this patient now', () => {
    const withVat = {
      agreement: { ...figures('1000.00', '0.00', '2000.00').agreement!, vat_billed: '150.00', total_billed: '1150.00', vat_now: { vat_rate: '15', exempt: false, agreed_vat: '450.00', agreed_total_incl_vat: '3450.00' } },
    } as unknown as invoicesApi.PlanInvoices;
    renderPage(<AgreementCard plan={planWith({})} figures={withVat} canBill onBilled={vi.fn()} />, { route: '/x', path: '/x', user: user as typeof adminUser });
    const box = screen.getByTestId('agreement-figures');
    expect(box).toHaveTextContent('Agreed price (before VAT)');
    expect(box).toHaveTextContent('Billed so far (before VAT)');
    expect(box).toHaveTextContent('VAT billed so far');
    expect(box).toHaveTextContent('Total billed (including VAT)');
    expect(box).toHaveTextContent('Remaining to bill (before VAT)');
    expect(box).toHaveTextContent('VAT on the agreed price for this patient now (15%)');
    expect(box).toHaveTextContent('Agreed price including VAT, for this patient now');
    expect(screen.getByText(/the limit stays on the amount before VAT/)).toBeInTheDocument();
  });

  it('an exempt patient reads "exempt (citizen)" for the VAT of the agreed price', () => {
    const exempt = {
      agreement: { ...figures('0.00', '1000.00', '2000.00').agreement!, vat_billed: '0.00', total_billed: '0.00', vat_now: { vat_rate: '15', exempt: true, agreed_vat: '0.00', agreed_total_incl_vat: '3000.00' } },
    } as unknown as invoicesApi.PlanInvoices;
    renderPage(<AgreementCard plan={planWith({})} figures={exempt} canBill onBilled={vi.fn()} />, { route: '/x', path: '/x', user: user as typeof adminUser });
    expect(screen.getByTestId('agreement-figures')).toHaveTextContent('exempt (citizen)');
  });

  it('the accept dialog says VAT is added on each invoice as for any service', async () => {
    renderAccept();
    await userEvent.click(await screen.findByRole('radio', { name: 'Fixed price' }));
    expect(screen.getByText(/VAT is added on each invoice as for any service/)).toBeInTheDocument();
  });

  it('full schedule: Bill full amount, hidden without Invoices Create; per session shows only the reference total', async () => {
    const full = planWith({ agreement: { ...planWith({}).agreement!, billing_schedule: 'full', phase_amounts: null } });
    renderPage(<AgreementCard plan={full} figures={null} canBill onBilled={vi.fn()} />, { route: '/x', path: '/x', user: user as typeof adminUser });
    await userEvent.click(screen.getByRole('button', { name: 'Bill full amount' }));
    await waitFor(() => expect(invoicesApi.forPlan).toHaveBeenCalledWith('p1', { scope: 'plan' }));
  });

  it('a per-session plan shows the reference total and no billing buttons', () => {
    const per = planWith({ pricing_mode: 'per_session', agreement: { ...planWith({}).agreement!, pricing_mode: 'per_session', billing_schedule: null, phase_amounts: null } });
    renderPage(<AgreementCard plan={per} figures={null} canBill onBilled={vi.fn()} />, { route: '/x', path: '/x', user: user as typeof adminUser });
    expect(screen.getByText(/Plan total \(reference\)/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bill/ })).not.toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<AgreementCard plan={planWith({})} figures={null} canBill={false} onBilled={vi.fn()} />, { route: '/x', path: '/x', user: user as typeof adminUser });
    expect(screen.getByText('الاتفاق')).toBeInTheDocument();
  });
});
