import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminBillingSettings from '../../pages/AdminBillingSettings';
import * as settingsApi from '../../api/billing-settings';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';
import { NAV_SECTIONS } from '../../layout/navigation';

vi.mock('../../api/billing-settings');
vi.mock('../../api/organizations', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/organizations')>()), get: vi.fn(async () => ({ id: 'org1', name: 'Clinic', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en', status: 'active', follow_up_window_days: 14, free_follow_ups: null })) }));

const settings = (over: Partial<settingsApi.BillingSettings> = {}): settingsApi.BillingSettings => ({
  vat_rate: '15.00', vat_exempt_citizens: true, default_new_consultation_fee: '150.00', default_follow_up_fee: '75.00', payment_terms_days: 0, max_discount_pct: null,
  checkin_payment_required: true, checkin_payment_rule: 'full_share',
  currency: 'SAR', tax_id: '300123456700003', country: 'SA', follow_up_fees: [],
  providers: [
    { id: 'p1', first_name: 'Dina', last_name: 'Doctor', first_name_ar: 'دينا', last_name_ar: 'الطبيبة', new_consultation_fee: '300.00', follow_up_fee: null },
    { id: 'p2', first_name: 'Omar', last_name: 'Smith', first_name_ar: null, last_name_ar: null, new_consultation_fee: null, follow_up_fee: null },
  ],
  ...over,
});

const billingAdmin = { ...adminUser, permissions: [...adminUser.permissions, 'billing_settings:write'], organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };
const renderAdmin = () => renderPage(<AdminBillingSettings />, { route: '/admin/billing', path: '/admin/billing', user: billingAdmin as typeof adminUser });

/** 022 US1 (contracts/ui.md *AdminBillingSettings*): VAT, citizen exemption, default fees, payment terms and provider fees. */
describe('<AdminBillingSettings>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(settingsApi.get).mockReset().mockResolvedValue(settings());
    vi.mocked(settingsApi.update).mockReset();
    vi.mocked(settingsApi.updateFees).mockReset();
  });

  it('shows the current settings, the read-only currency and tax number, and the branch country', async () => {
    renderAdmin();
    expect(await screen.findByLabelText(/^VAT rate/)).toHaveValue(15);
    expect(screen.getByLabelText(/^New consultation fee/)).toHaveValue(150);
    expect(screen.getByLabelText(/^Payment terms/)).toHaveValue(0);
    expect(screen.getByRole('checkbox', { name: 'Exempt citizens from VAT' })).toBeChecked();
    // Named by its visible label, never by its value ("on").
    const exemptId = screen.getByRole('checkbox', { name: 'Exempt citizens from VAT' }).getAttribute('aria-labelledby') as string;
    expect(document.getElementById(exemptId)).toHaveTextContent('Exempt citizens from VAT');
    expect(screen.getByText(/branch country \(SA\)/)).toBeInTheDocument();
    expect(screen.getByText('300123456700003')).toBeInTheDocument();
  });

  // Owner 2026-10-23 (MVP v1.37 §12 rule 34): the clinic chooses its currency until the first issued invoice or payment.
  it('chooses the currency from every ISO code (common ones first) and sends only a change', async () => {
    const user = userEvent.setup();
    vi.mocked(settingsApi.update).mockResolvedValue({ ...settings({ currency: 'EGP' }), providers: undefined } as never);
    renderAdmin();
    const select = await screen.findByRole('combobox', { name: /^Currency/ });
    expect(select).toHaveValue('SAR');
    expect(select).toBeEnabled();
    expect(within(select).getByRole('option', { name: /Egyptian Pound \(EGP\)/ })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: /US Dollar \(USD\)/ })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: /Japanese Yen \(JPY\)/ })).toBeInTheDocument();
    await user.selectOptions(select, 'EGP');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(settingsApi.update).toHaveBeenCalledWith(expect.objectContaining({ currency: 'EGP' })));
  });

  it('locks the currency once the clinic has issued invoices or payments, and never sends it then', async () => {
    const user = userEvent.setup();
    vi.mocked(settingsApi.get).mockResolvedValue(settings({ currency_locked: true }));
    vi.mocked(settingsApi.update).mockResolvedValue({ ...settings({ currency_locked: true }), providers: undefined } as never);
    renderAdmin();
    const select = await screen.findByRole('combobox', { name: /^Currency/ });
    expect(select).toBeDisabled();
    expect(screen.getByText(/Locked: this clinic already has issued invoices or payments/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(settingsApi.update).toHaveBeenCalled());
    expect(vi.mocked(settingsApi.update).mock.calls[0][0]).not.toHaveProperty('currency');
  });

  it('copes with an answer that has no providers (the API sends them to Services Write only): empty fee table, no crash', async () => {
    const { providers: _providers, ...withoutProviders } = settings();
    vi.mocked(settingsApi.get).mockResolvedValue(withoutProviders as settingsApi.BillingSettings);
    renderAdmin();
    expect(await screen.findByLabelText(/^VAT rate/)).toHaveValue(15);
    expect(screen.queryByLabelText('New consultation for Dina Doctor')).toBeNull();
    expect(screen.getByText('No active providers')).toBeInTheDocument();
  });

  it('saves the changed settings', async () => {
    vi.mocked(settingsApi.update).mockResolvedValue({ ...settings(), vat_rate: '5.00', payment_terms_days: 30, vat_exempt_citizens: false });
    renderAdmin();
    const vat = await screen.findByLabelText(/^VAT rate/);
    await userEvent.clear(vat);
    await userEvent.type(vat, '5');
    const terms = screen.getByLabelText(/^Payment terms/);
    await userEvent.clear(terms);
    await userEvent.type(terms, '30');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Exempt citizens from VAT' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(settingsApi.update).toHaveBeenCalledWith({
        vat_rate: '5', vat_exempt_citizens: false, default_new_consultation_fee: '150.00', default_follow_up_fee: '75.00', payment_terms_days: 30,
        max_discount_pct: null, checkin_payment_required: true, checkin_payment_rule: 'full_share',
      })
    );
    expect(await screen.findByText('Billing settings saved')).toBeInTheDocument();
    expect(screen.getByLabelText(/^VAT rate/)).toHaveValue(5);
  });

  it('037: saves the maximum discount per invoice, and an empty box as no cap', async () => {
    vi.mocked(settingsApi.update).mockResolvedValue({ ...settings(), max_discount_pct: '12.50' });
    renderAdmin();
    const max = await screen.findByLabelText(/^Maximum discount per invoice/);
    await userEvent.type(max, '12.5');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(settingsApi.update).toHaveBeenCalledWith(expect.objectContaining({ max_discount_pct: '12.5' })));
    expect(await screen.findByLabelText(/^Maximum discount per invoice/)).toHaveValue(12.5);
  });

  // 039 (MVP v1.35 §12 rule 33, owner decisions 1–2): payment before the waiting room.
  it('039: payment before the waiting room — on with the full patient share; the amount hides when it is off', async () => {
    vi.mocked(settingsApi.update).mockImplementation(async (input) => ({ ...settings(), ...input }) as settingsApi.BillingSettings);
    renderAdmin();
    const toggle = await screen.findByRole('checkbox', { name: 'Payment before the waiting room' });
    expect(toggle).toBeChecked();
    const rule = screen.getByRole('combobox', { name: 'Amount due at check-in' });
    expect(rule).toHaveValue('full_share');
    expect(within(rule).getByRole('option', { name: 'Any payment' })).toBeInTheDocument();
    await userEvent.selectOptions(rule, 'any_amount');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(settingsApi.update).toHaveBeenCalledWith(expect.objectContaining({ checkin_payment_required: true, checkin_payment_rule: 'any_amount' })));

    await userEvent.click(screen.getByRole('checkbox', { name: 'Payment before the waiting room' }));
    expect(screen.queryByRole('combobox', { name: 'Amount due at check-in' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(settingsApi.update).toHaveBeenLastCalledWith(expect.objectContaining({ checkin_payment_required: false, checkin_payment_rule: 'any_amount' })));
  });

  it('shows a rejected range on its field', async () => {
    vi.mocked(settingsApi.update).mockRejectedValue(makeApiError(400, 'Validation failed', { vat_rate: 'VAT rate is invalid' }));
    renderAdmin();
    await userEvent.click(await screen.findByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(screen.getByLabelText(/^VAT rate/)).toHaveAttribute('aria-invalid', 'true'));
  });

  it('lists the providers with their own fees; an empty box sends null (the default)', async () => {
    vi.mocked(settingsApi.updateFees).mockResolvedValue({ id: 'p1', new_consultation_fee: '350.00', follow_up_fee: null });
    renderAdmin();
    const fee = await screen.findByLabelText('New consultation for Dina Doctor');
    expect(fee).toHaveValue(300);
    expect(screen.getByLabelText('Follow-up for Dina Doctor')).toHaveValue(null);
    expect(screen.getByLabelText('Follow-up for Dina Doctor')).toHaveAttribute('placeholder', expect.stringContaining('75.00'));
    await userEvent.clear(fee);
    await userEvent.type(fee, '350');
    const row = screen.getAllByRole('row')[1];
    await userEvent.click(within(row).getByRole('button', { name: 'Save fees' }));
    await waitFor(() => expect(settingsApi.updateFees).toHaveBeenCalledWith('p1', { new_consultation_fee: '350', follow_up_fee: null }));
    expect(await screen.findByText('Fees saved')).toBeInTheDocument();
  });

  it('shows the Arabic page', async () => {
    await switchLanguage('ar');
    renderAdmin();
    expect(await screen.findByRole('heading', { name: 'إعدادات الفوترة' })).toBeInTheDocument();
    expect(screen.getByText('دينا الطبيبة')).toBeInTheDocument();
    // 048 (MVP v1.46 §8 rule 18, D4): the day's queue is «قائمة الانتظار» in Arabic.
    expect(screen.getByRole('checkbox', { name: 'الدفع قبل الدخول إلى قائمة الانتظار' })).toBeChecked();
    expect(screen.getByRole('option', { name: 'حصة المريض كاملة' })).toBeInTheDocument();
  });

  // 049 (MVP v1.47 §5 SR2–SR3): "not set" is not 0.
  describe('049: not set and free', () => {
    const unset = () =>
      settings({
        default_new_consultation_fee: null, default_follow_up_fee: null, billing_confirmed_at: null,
        providers: [
          { id: 'p1', first_name: 'Dina', last_name: 'Doctor', first_name_ar: 'دينا', last_name_ar: 'الطبيبة', new_consultation_fee: '300.00', follow_up_fee: '0.00' },
          { id: 'p2', first_name: 'Omar', last_name: 'Smith', first_name_ar: null, last_name_ar: null, new_consultation_fee: null, follow_up_fee: null },
        ],
      });

    it('reads an empty default as *Not set*, flags the providers left without a fee, and says invoices wait for a first Save', async () => {
      vi.mocked(settingsApi.get).mockResolvedValue(unset());
      renderAdmin();
      const fee = await screen.findByLabelText(/^New consultation fee/);
      expect(fee).toHaveValue(null);
      expect(fee).toHaveAttribute('placeholder', 'Not set');
      expect(screen.getAllByText(/0 means free/).length).toBeGreaterThan(0);
      expect(screen.getByText('Review these settings and press Save — invoices cannot be issued before.')).toBeInTheDocument();
      expect(screen.getByLabelText('Follow-up for Omar Smith')).toHaveAttribute('placeholder', 'Not set');
      expect(within(screen.getByTestId('provider-fees-p2')).getByText('Not set')).toBeInTheDocument();
      // Dina chose both her fees (0 for follow-ups is free): no badge.
      expect(within(screen.getByTestId('provider-fees-p1')).queryByText('Not set')).not.toBeInTheDocument();
    });

    it('sends a default only when typed (an empty box is never sent), and 0 as a chosen free fee', async () => {
      vi.mocked(settingsApi.get).mockResolvedValue(unset());
      vi.mocked(settingsApi.update).mockResolvedValue({ ...unset(), default_new_consultation_fee: '0.00', billing_confirmed_at: '2026-10-28T08:00:00.000Z', providers: undefined } as never);
      renderAdmin();
      // 054: the follow-up fee now lives in the Follow-up policy card; the new-consultation default keeps this rule.
      await userEvent.type(await screen.findByLabelText(/^New consultation fee/), '0');
      await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(settingsApi.update).toHaveBeenCalled());
      const sent = vi.mocked(settingsApi.update).mock.calls[0][0];
      expect(sent).toMatchObject({ default_new_consultation_fee: '0' });
      expect(sent).not.toHaveProperty('default_follow_up_fee');
      await waitFor(() => expect(screen.queryByText(/invoices cannot be issued before/)).not.toBeInTheDocument());
    });

    it('focuses the provider named in the address (?provider=)', async () => {
      vi.mocked(settingsApi.get).mockResolvedValue(unset());
      renderPage(<AdminBillingSettings />, { route: '/admin/billing?provider=p2', path: '/admin/billing', user: billingAdmin as typeof adminUser });
      const box = await screen.findByLabelText('New consultation for Omar Smith');
      await waitFor(() => expect(box).toHaveFocus());
    });
  });

  // contracts/ui.md *Sidebar*: `nav.administration` gains Services and Billing settings (not the billing section).
  it('puts the page in the administration menu for billing_settings:write', () => {
    const billing = NAV_SECTIONS.find((s) => s.labelKey === 'nav.billing');
    expect(billing?.items.find((i) => i.labelKey === 'nav.billing_settings')).toBeUndefined();
    expect(billing?.items.find((i) => i.labelKey === 'nav.invoices')?.permissions).toEqual(['invoices:read']);
    const administration = NAV_SECTIONS.find((s) => s.labelKey === 'nav.administration');
    expect(administration?.items.find((i) => i.labelKey === 'nav.billing_settings')).toMatchObject({ to: '/admin/billing', permissions: ['billing_settings:write'] });
  });
});
