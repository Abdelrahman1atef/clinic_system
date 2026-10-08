import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { OutstandingTab, MIN_BALANCE_DEBOUNCE_MS } from '../../../components/reports/OutstandingTab';
import type { ReportTabFilters, ReportTabProps } from '../../../components/reports/reportTabs';
import * as reportsApi from '../../../api/reports';
import * as messagesApi from '../../../api/messages';
import * as templatesApi from '../../../api/message-templates';
import * as consentApi from '../../../api/consent';
import { renderPage } from '../../render';
import { switchLanguage, t } from '../../setup';
import { TEMPLATES, fakePreview, messageRow } from '../messages/fixtures';
import { GENERATED_AT, OWING_OMAR, OWING_SARA, outstandingAnswer } from './fixtures';
import { accountantUser, doctorWithReports, ownerWithReports } from './users';

vi.mock('../../../api/reports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/reports')>();
  return { ...actual, outstanding: vi.fn() };
});
vi.mock('../../../api/messages');
vi.mock('../../../api/message-templates');
vi.mock('../../../api/consent');

const FILTERS: ReportTabFilters = { from: '2026-10-01', to: '2026-10-08', group_by: 'day', branch_id: null, provider_id: null };

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
};

const render = (props: Partial<ReportTabProps> = {}, user = ownerWithReports) => {
  const all: ReportTabProps = { filters: FILTERS, scope: 'all', onGenerated: vi.fn(), onError: vi.fn(), onFilter: vi.fn(), ...props };
  renderPage(<OutstandingTab {...all} />, { route: '/reports', path: '/reports', user, extraRoutes: <Route path="*" element={<Where />} /> });
  return all;
};

const list = () => screen.findByRole('region', { name: t('reports.outstanding.list') });
const rowOf = (container: HTMLElement, text: string) => within(container).getByText(text).closest('tr') as HTMLElement;
/** A StatCard: the label, then the value (`dir="ltr"`), then the hint. */
const stat = (label: string) =>
  screen.getAllByText(label).find((el) => el.nextElementSibling?.getAttribute('dir') === 'ltr')?.parentElement as HTMLElement;

/**
 * 025 US3 (FR-016–FR-018; contracts/ui.md *OutstandingTab*): the totals, the ageing chart beside the list (largest first,
 * the five buckets, a name opening the patient's *Billing* tab), the minimum amount (debounced), the patients left out,
 * and *Send payment reminder* opening 023's send dialog pre-filled.
 */
describe('<OutstandingTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportsApi.outstanding).mockReset().mockResolvedValue(outstandingAnswer());
    vi.mocked(templatesApi.list).mockReset().mockResolvedValue(TEMPLATES);
    vi.mocked(messagesApi.preview).mockReset().mockImplementation(fakePreview());
    vi.mocked(messagesApi.send).mockReset().mockResolvedValue(messageRow({ id: 'm9', status: 'queued' }));
    vi.mocked(consentApi.get).mockReset().mockResolvedValue({
      whatsapp_opt_in: true, sms_opt_in: true, email_opt_in: true, marketing_opt_in: false, consent_date: null, updated_by: null, marketing_method: null,
      marketing_changed_at: null, marketing_changed_by: null, recorded: false,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the totals, with Insurers owe leading to the receivables', async () => {
    const props = render();
    await waitFor(() => expect(stat('Insurers owe')).toBeTruthy());
    expect(reportsApi.outstanding).toHaveBeenCalledWith({ branch_id: undefined, min_balance: undefined, skip: 0, take: 20, fresh: false });
    expect(stat('Outstanding')).toHaveTextContent(/1,500\.00/);
    expect(stat('Outstanding')).toHaveTextContent('2 patients');
    expect(stat('Over 90 days')).toHaveTextContent(/1,200\.00/);
    expect(stat('Over 90 days')).toHaveTextContent('80% of the outstanding');
    expect(stat('Credits due to patients')).toHaveTextContent(/30\.00/);
    expect(stat('Credits due to patients')).toHaveTextContent('1 patient');
    expect(screen.getByRole('link', { name: /Insurers owe/ })).toHaveAttribute('href', '/billing/receivables');
    await waitFor(() => expect(props.onGenerated).toHaveBeenLastCalledWith(GENERATED_AT, expect.any(Function)));
  });

  it('lists who owes, largest first, in the five age buckets, with a totals row (FR-016)', async () => {
    render();
    const region = await list();
    expect(within(region).getByRole('img', { name: 'Outstanding by days past the due date' })).toBeInTheDocument();
    const rows = within(region).getAllByRole('row');
    // Header, Sara, Omar, Total.
    expect(rows).toHaveLength(4);
    expect(rows[1]).toHaveTextContent('Sara Ali');
    expect(rows[2]).toHaveTextContent('Omar Hasan');
    const sara = rowOf(region, 'Sara Ali');
    expect(sara).toHaveTextContent(/1,200\.00/);
    expect(sara).toHaveTextContent('2026-07-05');
    expect(sara).toHaveTextContent('2026-08-01');
    expect(within(sara).getByText('+966500000001')).toHaveAttribute('dir', 'ltr');
    // The credit due is shown apart, never netted (§21 Reporting #8).
    expect(rowOf(region, 'Omar Hasan')).toHaveTextContent(/Credit due SAR\s?30\.00/);
    const total = rowOf(region, 'Total');
    expect(total).toHaveTextContent('2 patients');
    expect(total).toHaveTextContent(/1,500\.00/);
  });

  it('opens the patient\'s Billing tab from a name (FR-018)', async () => {
    render();
    const region = await list();
    const link = within(region).getByRole('link', { name: 'Sara Ali' });
    expect(link).toHaveAttribute('href', `/patients/${OWING_SARA.id}?tab=billing`);
    await userEvent.click(link);
    expect(await screen.findByTestId('where')).toHaveTextContent(`/patients/${OWING_SARA.id}?tab=billing`);
  });

  it('opens 023\'s send dialog pre-filled with the payment reminder — 2 clicks to send (FR-018)', async () => {
    // The server fills the amount from the patient's balance when no invoice is named (023 message.service).
    const filled = fakePreview();
    vi.mocked(messagesApi.preview).mockImplementation((input) => filled({ ...input, related: { type: 'invoice', id: 'balance' } }));
    const user = userEvent.setup();
    render();
    const region = await list();
    await user.click(within(rowOf(region, 'Omar Hasan')).getByRole('button', { name: 'Send payment reminder' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Send a message to Omar Hasan' }));
    expect(dialog.getByText(/^About the outstanding balance of/)).toHaveTextContent('300.00');
    await waitFor(() => expect(dialog.getByLabelText('Template')).toHaveValue('pay-wa-en'));
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Send' })).toBeEnabled());
    await user.click(dialog.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(messagesApi.send).toHaveBeenCalledWith(expect.objectContaining({ patient_id: OWING_OMAR.id, template_id: 'pay-wa-en' })));
  });

  it('offers no reminder without Messages Send', async () => {
    render({ scope: 'financial' }, accountantUser);
    const region = await list();
    expect(within(region).queryByRole('button', { name: 'Send payment reminder' })).toBeNull();
  });

  it('sends the minimum once typing stops, says who is left out, and starts again at page 1', async () => {
    vi.mocked(reportsApi.outstanding).mockResolvedValue(outstandingAnswer({ total: 45 }));
    render();
    const region = await list();
    // Page 2 of 3.
    await userEvent.click(within(region).getByRole('button', { name: '2' }));
    await waitFor(() => expect(reportsApi.outstanding).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 20, take: 20 })));

    vi.mocked(reportsApi.outstanding).mockResolvedValue(
      outstandingAnswer({ filters: { branch_id: null, min_balance: '100.00' }, below_minimum: { patients: 3, amount: '180.00' } })
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = vi.mocked(reportsApi.outstanding).mock.calls.length;
    fireEvent.change(screen.getByLabelText('Minimum owed'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Minimum owed'), { target: { value: '100' } });
    act(() => {
      vi.advanceTimersByTime(MIN_BALANCE_DEBOUNCE_MS - 50);
    });
    expect(vi.mocked(reportsApi.outstanding).mock.calls.length).toBe(calls);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    vi.useRealTimers();
    await waitFor(() => expect(reportsApi.outstanding).toHaveBeenLastCalledWith({ branch_id: undefined, min_balance: '100', skip: 0, take: 20, fresh: false }));
    expect(vi.mocked(reportsApi.outstanding).mock.calls.length).toBe(calls + 1);
    expect(await screen.findByText(/3 patients owing less than SAR\s?100\.00 \(SAR\s?180\.00 in total\) are not listed/)).toBeInTheDocument();
  });

  it('never sends an invalid minimum', async () => {
    render();
    await list();
    const calls = vi.mocked(reportsApi.outstanding).mock.calls.length;
    fireEvent.change(screen.getByLabelText('Minimum owed'), { target: { value: '1.234' } });
    expect(await screen.findByText(t('reports.outstanding.min_invalid'))).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, MIN_BALANCE_DEBOUNCE_MS + 100));
    expect(vi.mocked(reportsApi.outstanding).mock.calls.length).toBe(calls);
  });

  it('narrows to the page\'s branch', async () => {
    render({ filters: { ...FILTERS, branch_id: 'b2' } });
    await list();
    expect(reportsApi.outstanding).toHaveBeenCalledWith(expect.objectContaining({ branch_id: 'b2' }));
  });

  it('says when nobody owes', async () => {
    vi.mocked(reportsApi.outstanding).mockResolvedValue(
      outstandingAnswer({ items: [], total: 0, totals: { patients: 0, outstanding: '0.00', buckets: outstandingAnswer().totals.buckets } })
    );
    render();
    const region = await list();
    expect(within(region).getByText('No patient owes the clinic money')).toBeInTheDocument();
  });

  it('reports a failed first load to the page', async () => {
    const failure = new Error('boom');
    vi.mocked(reportsApi.outstanding).mockRejectedValue(failure);
    const props = render({}, doctorWithReports);
    await waitFor(() => expect(props.onError).toHaveBeenCalledWith(failure));
    expect(await screen.findByText(t('reports.load_failed'))).toBeInTheDocument();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    render();
    expect(await screen.findByRole('region', { name: 'المرضى المدينون' })).toBeInTheDocument();
    expect(screen.getAllByText('أكثر من 90 يومًا').length).toBeGreaterThan(0);
  });
});
