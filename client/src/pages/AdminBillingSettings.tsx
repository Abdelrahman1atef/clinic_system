import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Receipt } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { useFieldErrors } from '../hooks/useFieldErrors';
import * as settingsApi from '../api/billing-settings';
import { isApiError } from '../api/client';
import { formatMoney } from '../utils/money';
import { currencyOptions } from '../utils/currencies';
import {
  Alert, Badge, Button, Card, DetailCard, DetailRow, Input, PageHeader, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, Toggle, useToast,
} from '../components/ui';
import { notifySetupChanged } from '../components/setup/setupSignal';
import FollowUpPolicyCard from '../components/billing/FollowUpPolicyCard';
import { usePermissions } from '../hooks/usePermissions';

interface SettingsForm {
  vat_rate: string;
  vat_exempt_citizens: boolean;
  /** 049 (MVP v1.47 §5 SR2): '' = not chosen yet (never sent); '0' = free. */
  default_new_consultation_fee: string;
  default_follow_up_fee: string;
  payment_terms_days: string;
  /** 037 (MVP v1.33 §12 rule 30): '' = no cap. */
  max_discount_pct: string;
  /** 039 (MVP v1.35 §12 rule 33): payment before the waiting room and how much of it. */
  checkin_payment_required: boolean;
  checkin_payment_rule: settingsApi.CheckinPaymentRule;
  /** MVP v1.37 §12 rule 34: the clinic's currency (ISO 4217). */
  currency: string;
}

const formOf = (s: settingsApi.BillingSettings): SettingsForm => ({
  vat_rate: s.vat_rate,
  vat_exempt_citizens: s.vat_exempt_citizens,
  default_new_consultation_fee: s.default_new_consultation_fee ?? '',
  default_follow_up_fee: s.default_follow_up_fee ?? '',
  payment_terms_days: String(s.payment_terms_days),
  max_discount_pct: s.max_discount_pct ?? '',
  // An answer from before 039 has neither: the defaults (on, the full patient share).
  checkin_payment_required: s.checkin_payment_required ?? true,
  checkin_payment_rule: s.checkin_payment_rule ?? 'full_share',
  currency: s.currency,
});

/** 039 (MVP v1.35 §12 rule 33): the amount that admits the patient — the full patient share (default) or any payment. */
const CHECKIN_PAYMENT_RULES: readonly settingsApi.CheckinPaymentRule[] = ['full_share', 'any_amount'];

/** An empty fee box sends `null` (use the default); anything else is the amount typed. */
const feeInput = (value: string) => (value.trim() === '' ? null : value.trim());


/**
 * 022 US1 (MVP v1.17 §12 rule 12, contracts/ui.md *AdminBillingSettings*): VAT rate, the citizen exemption, the default
 * consultation fees and payment terms, and each provider's own fees. Services Write (Owner, Admin) changes them; the tax
 * number is read from the organisation. Owner 2026-10-23 (MVP v1.37 §12 rule 34): the currency is chosen here, from every
 * ISO 4217 code, until the clinic's first issued invoice or payment locks it. 049 (MVP v1.47 §5 SR2–SR3): a default fee left empty
 * reads *Not set* (0 means free, chosen on purpose); each provider whose fee for a category is not set carries a *Not set* badge;
 * `?provider=<id>` (the *Finish setup* links and the refusal's *Fix it*) focuses that provider's row; until the settings were saved
 * once the page says invoices cannot be issued before — any *Save* confirms them.
 */
export default function AdminBillingSettings() {
  const { t, i18n } = useTranslation();
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const { can } = usePermissions();
  const [searchParams] = useSearchParams();
  const focusProvider = searchParams.get('provider');
  const [settings, setSettings] = useState<settingsApi.BillingSettings | null>(null);
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [fees, setFees] = useState<Record<string, { new_consultation_fee: string; follow_up_fee: string }>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingFees, setSavingFees] = useState<string | null>(null);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const ar = i18n.language === 'ar';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const s = await settingsApi.get();
      setSettings(s);
      setForm(formOf(s));
      setFees(Object.fromEntries((s.providers ?? []).map((p) => [p.id, { new_consultation_fee: p.new_consultation_fee ?? '', follow_up_fee: p.follow_up_fee ?? '' }])));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  // 049: the provider named in the address (a *Finish setup* link, a refusal's *Fix it*) — their first fee box, once listed.
  const listed = !!settings?.providers?.some((p) => p.id === focusProvider);
  useEffect(() => {
    if (!focusProvider || !listed) return;
    const box = document.getElementsByName(`new-fee-${focusProvider}`)[0];
    if (box instanceof HTMLElement) box.focus();
  }, [focusProvider, listed]);

  const set = <K extends keyof SettingsForm>(field: K, value: SettingsForm[K]) => {
    setForm((prev) => (prev ? { ...prev, [field]: value } : prev));
    clearField(field);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    reset();
    try {
      const saved = await settingsApi.update({
        vat_rate: form.vat_rate.trim(),
        vat_exempt_citizens: form.vat_exempt_citizens,
        // 049 (§5 SR2): a default typed is sent; an empty box is left out — a chosen default is never cleared back to "not set".
        ...(form.default_new_consultation_fee.trim() ? { default_new_consultation_fee: form.default_new_consultation_fee.trim() } : {}),
        ...(form.default_follow_up_fee.trim() ? { default_follow_up_fee: form.default_follow_up_fee.trim() } : {}),
        payment_terms_days: Number(form.payment_terms_days),
        max_discount_pct: form.max_discount_pct.trim() === '' ? null : form.max_discount_pct.trim(),
        checkin_payment_required: form.checkin_payment_required,
        checkin_payment_rule: form.checkin_payment_rule,
        ...(settings?.currency_locked || form.currency === settings?.currency ? {} : { currency: form.currency }),
      });
      // Every money figure of the session reads the clinic currency from the signed-in user.
      if (user?.organization && saved.currency && saved.currency !== user.organization.currency) updateUser({ organization: { ...user.organization, currency: saved.currency } });
      setSettings((prev) => (prev ? { ...prev, ...saved } : prev));
      setForm(formOf({ ...(settings as settingsApi.BillingSettings), ...saved }));
      toast.show({ variant: 'success', message: t('billingSettings.saved') });
      // 049 (§5 SR7): the *Finish setup* list may have changed (fees chosen, the settings confirmed).
      notifySetupChanged();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const setFee = (id: string, field: 'new_consultation_fee' | 'follow_up_fee', value: string) =>
    setFees((prev) => ({ ...prev, [id]: { ...prev[id], [field]: value } }));

  const saveFees = async (id: string) => {
    setSavingFees(id);
    setError(null);
    try {
      const f = fees[id];
      const saved = await settingsApi.updateFees(id, { new_consultation_fee: feeInput(f.new_consultation_fee), follow_up_fee: feeInput(f.follow_up_fee) });
      // 049: the row's *Not set* badge follows what was saved.
      setSettings((prev) =>
        prev ? { ...prev, providers: (prev.providers ?? []).map((p) => (p.id === id ? { ...p, new_consultation_fee: saved.new_consultation_fee, follow_up_fee: saved.follow_up_fee } : p)) } : prev
      );
      toast.show({ variant: 'success', message: t('billingSettings.fees_saved') });
      notifySetupChanged();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setSavingFees(null);
    }
  };

  const currency = settings?.currency ?? user?.organization?.currency ?? 'SAR';
  const providerName = (p: settingsApi.ProviderFees) => (ar && p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}`.trim() : `${p.first_name} ${p.last_name}`);
  // 049 (§5 SR2): a provider's box shows the clinic default it falls back to, or *Not set* when the clinic has none either.
  const defaultHint = (value: string | null) => (value === null ? t('billingSettings.not_set') : t('billingSettings.default_is', { amount: formatMoney(value, currency, i18n.language) }));
  const feeNotSet = (p: settingsApi.ProviderFees) =>
    (p.new_consultation_fee === null && settings?.default_new_consultation_fee === null) || (p.follow_up_fee === null && settings?.default_follow_up_fee === null);

  return (
    <div>
      <PageHeader title={t('billingSettings.title')} icon={<Receipt />} subtitle={t('billingSettings.subtitle')} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      {loading && !settings ? (
        <Skeleton />
      ) : settings && form ? (
        <div className="flex flex-col gap-ds-6">
          {/* 049 (§5 SR3, §12 rule 17): no invoice is issued before these settings were reviewed and saved once. */}
          {settings.billing_confirmed_at === null && <Alert variant="warning">{t('billingSettings.unconfirmed')}</Alert>}
          <Card>
            <form id="billing-settings-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
              {banner && <Alert variant="error">{banner}</Alert>}
              <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
                <Input name="vat_rate" label={t('billingSettings.vat_rate')} type="number" min="0" max="100" step="0.01" inputMode="decimal" value={form.vat_rate} error={fieldErrors.vat_rate} onChange={(e) => set('vat_rate', e.target.value)} />
                <Input name="payment_terms_days" label={t('billingSettings.payment_terms_days')} type="number" min="0" max="365" step="1" hint={t('billingSettings.payment_terms_hint')} value={form.payment_terms_days} error={fieldErrors.payment_terms_days} onChange={(e) => set('payment_terms_days', e.target.value)} />
                <Input name="max_discount_pct" label={t('billingSettings.max_discount_pct')} type="number" min="0" max="100" step="0.01" dir="ltr" hint={t('billingSettings.max_discount_hint')} value={form.max_discount_pct} error={fieldErrors.max_discount_pct} onChange={(e) => set('max_discount_pct', e.target.value)} />
                <Input
                  name="default_new_consultation_fee"
                  label={`${t('billingSettings.default_new_fee')} (${currency})`}
                  // Owner decision 2026-12-29: a fee is a whole number of the currency's units.
                  type="number" min="0" step={1} inputMode="numeric"
                  placeholder={t('billingSettings.not_set')}
                  hint={t('billingSettings.free_hint')}
                  value={form.default_new_consultation_fee}
                  error={fieldErrors.default_new_consultation_fee}
                  onChange={(e) => set('default_new_consultation_fee', e.target.value)}
                />
              </div>
              <div>
                <Toggle name="vat_exempt_citizens" label={t('billingSettings.vat_exempt_citizens')} checked={form.vat_exempt_citizens} onChange={(v) => set('vat_exempt_citizens', v)} />
                <p className="mt-ds-1 text-sm text-text-secondary">{t('billingSettings.vat_exempt_citizens_hint', { country: settings.country ?? '—' })}</p>
              </div>
              {/* 039 (MVP v1.35 §12 rule 33, §8 rule 22): the consultation is paid before the waiting room — and how much of it. */}
              <div className="flex flex-col gap-ds-3">
                <div>
                  <Toggle
                    name="checkin_payment_required"
                    label={t('billingSettings.checkin_payment_required')}
                    checked={form.checkin_payment_required}
                    onChange={(v) => set('checkin_payment_required', v)}
                  />
                  <p className="mt-ds-1 text-sm text-text-secondary">{t('billingSettings.checkin_payment_hint')}</p>
                </div>
                {form.checkin_payment_required && (
                  <div className="sm:max-w-sm">
                    <Select
                      name="checkin_payment_rule"
                      label={t('billingSettings.checkin_payment_rule')}
                      value={form.checkin_payment_rule}
                      error={fieldErrors.checkin_payment_rule}
                      onChange={(e) => set('checkin_payment_rule', e.target.value as settingsApi.CheckinPaymentRule)}
                      options={CHECKIN_PAYMENT_RULES.map((rule) => ({ value: rule, label: t(`billingSettings.checkin_payment_rules.${rule}`) }))}
                    />
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
                <Select
                  name="currency"
                  label={t('billingSettings.currency')}
                  value={form.currency}
                  disabled={settings.currency_locked}
                  hint={t(settings.currency_locked ? 'billingSettings.currency_locked_hint' : 'billingSettings.currency_hint')}
                  error={fieldErrors.currency}
                  onChange={(e) => set('currency', e.target.value)}
                  options={currencyOptions(i18n.language, { common: t('billingSettings.currency_common'), all: t('billingSettings.currency_all') }, settings.currency)}
                />
                <DetailCard title={t('billingSettings.tax_id')}>
                  <DetailRow label={t('billingSettings.tax_id')} value={settings.tax_id ?? '—'} />
                </DetailCard>
              </div>
              <div>
                <Button type="submit" isLoading={saving}>{t('common.save')}</Button>
              </div>
            </form>
          </Card>

          {/* 054 (MVP v1.54 §5, FR-006): the owner's follow-up policy — window, how many follow-ups, the follow-up fee — in one card. */}
          {can('organization', 'write') && (
            <FollowUpPolicyCard
              settings={settings}
              onFeeSaved={(fee) => {
                setSettings((prev) => (prev ? { ...prev, default_follow_up_fee: fee } : prev));
                setForm((prev) => (prev ? { ...prev, default_follow_up_fee: fee ?? '' } : prev));
              }}
            />
          )}

          <section aria-labelledby="provider-fees-title">
            <h2 id="provider-fees-title" className="mb-ds-1 text-lg font-semibold text-text">{t('billingSettings.fees_title')}</h2>
            <p className="mb-ds-3 text-sm text-text-secondary">{t('billingSettings.fees_hint')}</p>
            <TableCard>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>{t('billingSettings.provider')}</TableHeaderCell>
                    <TableHeaderCell>{t('billingSettings.new_fee')}</TableHeaderCell>
                    <TableHeaderCell>{t('billingSettings.follow_up_fee')}</TableHeaderCell>
                    <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(settings.providers ?? []).length === 0 ? (
                    <TableEmpty message={t('billingSettings.no_providers')} colSpan={4} />
                  ) : (
                    (settings.providers ?? []).map((p) => {
                      const name = providerName(p);
                      const f = fees[p.id] ?? { new_consultation_fee: '', follow_up_fee: '' };
                      return (
                        <TableRow key={p.id} data-testid={`provider-fees-${p.id}`} className={p.id === focusProvider ? 'bg-warning-bg' : undefined}>
                          <TableCell>
                            <span className="flex flex-wrap items-center gap-ds-2">
                              <span>{name}</span>
                              {feeNotSet(p) && <Badge variant="warning">{t('billingSettings.not_set')}</Badge>}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Input
                              name={`new-fee-${p.id}`}
                              aria-label={t('billingSettings.fee_for', { fee: t('billingSettings.new_fee'), name })}
                              // Owner decision 2026-12-29: a fee is a whole number of the currency's units - no decimal point, and no
                              // spinner that lands on 0.07.
                              type="number" min="0" step={1} inputMode="numeric"
                              placeholder={defaultHint(settings.default_new_consultation_fee)}
                              value={f.new_consultation_fee}
                              onChange={(e) => setFee(p.id, 'new_consultation_fee', e.target.value)}
                            />
                          </TableCell>
                          <TableCell>
                            <Input
                              name={`follow-up-fee-${p.id}`}
                              aria-label={t('billingSettings.fee_for', { fee: t('billingSettings.follow_up_fee'), name })}
                              type="number" min="0" step={1} inputMode="numeric"
                              placeholder={defaultHint(settings.default_follow_up_fee)}
                              value={f.follow_up_fee}
                              onChange={(e) => setFee(p.id, 'follow_up_fee', e.target.value)}
                            />
                          </TableCell>
                          <TableCell>
                            <Button size="sm" variant="secondary" isLoading={savingFees === p.id} onClick={() => void saveFees(p.id)}>
                              {t('billingSettings.save_fees')}
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </TableCard>
          </section>
        </div>
      ) : null}
    </div>
  );
}
