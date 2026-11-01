import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Receipt } from 'lucide-react';
import * as invoicesApi from '../../api/invoices';
import type { PlanDetail } from '../../api/treatment-plans';
import { isApiError } from '../../api/client';
import { formatMoney } from '../../utils/money';
import { Badge, Button, Card, useToast } from '../ui';

interface Props {
  plan: PlanDetail;
  /** `GET /treatment-plans/:id/invoices` — the figures of a fixed plan (Invoices Read; `null` without them). */
  figures: invoicesApi.PlanInvoices | null;
  /** Invoices Create — may bill the agreement. */
  canBill: boolean;
  /** The draft that was made (the plan page opens it). */
  onBilled: (invoice: invoicesApi.PlanInvoiceResult) => void;
}

/**
 * 057 (MVP v1.57 §11, §12, FR-008): the plan's pricing agreement — per session (the reference total only) or one fixed price, with what is
 * billed (net of VAT) and what is left, and *Bill full amount* / *Bill phase n*. Nothing above the agreed price is ever billed: the server
 * refuses it, and the buttons hide once nothing is left.
 */
export function AgreementCard({ plan, figures, canBill, onBilled }: Props) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const agreement = plan.agreement;
  if (!agreement) return null;
  const fixed = plan.pricing_mode === 'fixed_plan';
  const money = (value: string) => formatMoney(value, agreement.currency, i18n.language);
  const phaseName = (id: string) => {
    const index = plan.phases.findIndex((p) => p.id === id);
    return index < 0 ? '' : `${plan.phases[index].phase_number}. ${plan.phases[index].name}`;
  };

  const bill = async (key: string, input: invoicesApi.PlanInvoiceInput) => {
    setBusy(key);
    try {
      onBilled(await invoicesApi.forPlan(plan.id, input));
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(null);
    }
  };

  const open = ['accepted', 'in_progress', 'completed'].includes(plan.status);
  const info = figures?.agreement ?? null;
  return (
    <Card title={t('planAgreement.title')} actions={<Badge variant={fixed ? 'info' : 'neutral'}>{t(`planAgreement.mode.${plan.pricing_mode ?? 'per_session'}`)}</Badge>}>
      <div className="space-y-ds-3" data-testid="agreement-card">
        <p className="text-md text-text">
          {fixed ? t('planAgreement.agreed_total', { amount: money(agreement.agreed_total) }) : t('planAgreement.reference_total', { amount: money(agreement.agreed_total) })}
        </p>
        {!fixed && <p className="text-sm text-text-secondary">{t('planAgreement.per_session_hint')}</p>}
        {fixed && info && (
          <dl className="grid grid-cols-1 gap-x-ds-4 gap-y-ds-1 text-sm sm:grid-cols-2" data-testid="agreement-figures">
            <dt className="text-text-secondary">{t('planAgreement.agreed_price')}</dt>
            <dd className="font-semibold text-text">{money(info.agreed_total)}</dd>
            <dt className="text-text-secondary">{t('planAgreement.billed_net')}</dt>
            <dd className="text-text">{money(info.billed_net)}</dd>
            {info.vat_billed !== undefined && (
              <>
                <dt className="text-text-secondary">{t('planAgreement.vat_billed')}</dt>
                <dd className="text-text">{money(info.vat_billed)}</dd>
              </>
            )}
            {info.total_billed !== undefined && (
              <>
                <dt className="text-text-secondary">{t('planAgreement.total_billed')}</dt>
                <dd className="text-text">{money(info.total_billed)}</dd>
              </>
            )}
            <dt className="text-text-secondary">{t('planAgreement.remaining_net')}</dt>
            <dd className="font-semibold text-text">{money(info.remaining_to_bill)}</dd>
            {info.vat_now && (
              <>
                <dt className="text-text-secondary">
                  {info.vat_now.exempt ? t('planAgreement.vat_now_exempt') : t('planAgreement.vat_now', { rate: new Intl.NumberFormat(i18n.language).format(Number(info.vat_now.vat_rate)) })}
                </dt>
                <dd className="text-text">{money(info.vat_now.agreed_vat)}</dd>
                <dt className="text-text-secondary">{t('planAgreement.total_now')}</dt>
                <dd className="text-text">{money(info.vat_now.agreed_total_incl_vat)}</dd>
              </>
            )}
          </dl>
        )}
        {fixed && info && <p className="text-xs text-text-secondary">{t('planAgreement.vat_note')}</p>}
        {fixed && agreement.billing_schedule === 'full' && canBill && open && (
          <Button size="sm" isLoading={busy === 'plan'} disabled={info !== null && Number(info.remaining_to_bill) <= 0} onClick={() => void bill('plan', { scope: 'plan' })}>
            <Receipt className="h-4 w-4" aria-hidden="true" />
            {t('planAgreement.bill_full')}
          </Button>
        )}
        {fixed && agreement.billing_schedule === 'by_phase' && (
          <ul className="divide-y divide-border" aria-label={t('planAgreement.phases')}>
            {(agreement.phase_amounts ?? []).map((p) => {
              const row = info?.phases.find((x) => x.phase_id === p.phase_id);
              const left = row ? Number(row.remaining) : Number(p.amount);
              return (
                <li key={p.phase_id} className="flex flex-wrap items-center gap-ds-3 py-ds-2">
                  <span className="font-semibold text-text">{phaseName(p.phase_id)}</span>
                  <span className="text-sm text-text-secondary">{t('planAgreement.phase_figures', { amount: money(p.amount), billed: money(row?.billed ?? '0'), remaining: money(row?.remaining ?? p.amount) })}</span>
                  {canBill && open && (
                    <Button size="sm" variant="secondary" isLoading={busy === p.phase_id} disabled={left <= 0} onClick={() => void bill(p.phase_id, { scope: 'phase', phase_id: p.phase_id })}>
                      {t('planAgreement.bill_phase', { name: phaseName(p.phase_id) })}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}
