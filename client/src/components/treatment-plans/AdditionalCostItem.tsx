import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as costsApi from '../../api/additional-costs';
import * as documentsApi from '../../api/documents';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { toothLabelOf } from '../dental/teeth';
import { dateLocale, timeAgo } from '../../utils/date';
import { openBlobInTab } from '../../utils/download';
import { formatMoney } from '../../utils/money';
import { Badge, Button, useToast } from '../ui';
import { DecisionDialog, RecordConsentDialog } from './AdditionalCostDialogs';

type BadgeVariant = 'success' | 'warning' | 'info' | 'danger' | 'primary' | 'secondary' | 'neutral';

/** The chip of each state: waiting states are amber, approved green, the three endings muted or red. */
export const COST_STATUS_VARIANT: Record<costsApi.AdditionalCostStatus, BadgeVariant> = {
  pending_patient_consent: 'warning',
  pending_financial_approval: 'info',
  approved: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
  expired: 'neutral',
  invalidated: 'neutral',
};

interface Props {
  cost: costsApi.AdditionalCost;
  /** Show whose plan it is (the approvers' queue) - on the plan page it is the plan's own card. */
  withPlan?: boolean;
  /** The request changed: the list reloads (an approval also changes the plan). */
  onChanged: (cost: costsApi.AdditionalCost) => void;
}

/**
 * 058 (MVP v1.58 §11 rules 23-26): one additional cost with its three events side by side - the request (who asked and why), the
 * patient's consent (who consented, and who recorded it - never the same fact) and the financial decision - and the actions the
 * caller may take now: *Record consent* (desk, doctor, Owner), *Approve* / *Reject* (finance), *Withdraw* (the one who asked, an Owner).
 */
export function AdditionalCostItem({ cost, withPlan = false, onChanged }: Props) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  // Audit CLN-02: a tooth is read in the reader's notation, never the stored Universal number.
  const [labelMode] = useToothLabelMode();
  const [consenting, setConsenting] = useState(false);
  const [deciding, setDeciding] = useState<costsApi.FinancialDecision | null>(null);
  const [busy, setBusy] = useState(false);
  const name = (p: { name: string; name_ar: string | null } | null) => (p ? (i18n.language === 'ar' && p.name_ar ? p.name_ar : p.name) : '');
  const money = (v: string) => formatMoney(v, cost.currency, i18n.language);
  const day = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language), { dateStyle: 'medium' });
  const label = cost.description || cost.service?.name || t(`additionalCosts.kind.${cost.kind}`);

  const withdraw = async () => {
    setBusy(true);
    try {
      onChanged(await costsApi.withdraw(cost.id));
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
    }
  };

  const openDocument = async () => {
    if (!cost.consent?.document) return;
    try {
      openBlobInTab(await documentsApi.fetchFile(cost.consent.document.id, { inline: true }));
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    }
  };

  const waitingConsent = cost.status === 'pending_patient_consent';
  const waitingFinance = cost.status === 'pending_financial_approval';
  const consent = cost.consent;
  return (
    <li className="space-y-ds-2 rounded-md border border-border p-ds-4" data-testid="additional-cost">
      <div className="flex flex-wrap items-center justify-between gap-ds-2">
        <p className="text-md font-semibold text-text">
          {label} · <span dir="ltr">{money(cost.proposed_amount)}</span>
          {cost.tooth_number ? <span className="ms-ds-2 text-sm text-text-secondary" dir="ltr">#{toothLabelOf(cost.tooth_number, labelMode)}</span> : null}
        </p>
        <Badge variant={COST_STATUS_VARIANT[cost.status]}>{t(`additionalCosts.status.${cost.status}`)}</Badge>
      </div>
      {withPlan && (
        <p className="text-sm text-text-secondary">
          <Link className="text-primary underline-offset-2 hover:underline" to={`/treatment-plans/${cost.plan.id}`}>{cost.plan.plan_number}</Link> · {name(cost.plan.patient)}
        </p>
      )}
      <p className="text-sm text-text">{cost.clinical_reason}</p>
      <p className="text-sm text-text-secondary">{t('additionalCosts.asked_by', { name: name(cost.requested_by), when: timeAgo(cost.requested_at, i18n.language) })}</p>
      {consent && (
        <p className="text-sm text-text-secondary" data-testid="consent-line">
          {t(`additionalCosts.outcome_line.${consent.outcome}`, {
            who: consent.given_by === 'guardian' ? t('additionalCosts.guardian_named', { name: consent.giver_name }) : t('additionalCosts.given_by.patient'),
            method: t(`additionalCosts.method.${consent.method}`),
          })}
          {' · '}
          {t('additionalCosts.recorded_by', { name: name(consent.recorded_by), when: timeAgo(consent.recorded_at, i18n.language) })}
          {consent.document && can('documents', 'read') && (
            <>
              {' · '}
              <Button variant="ghost" size="sm" onClick={() => void openDocument()}>{t('additionalCosts.open_document')}</Button>
            </>
          )}
        </p>
      )}
      {cost.financial && (
        <p className="text-sm text-text-secondary" data-testid="decision-line">
          {t(`additionalCosts.decision_line.${cost.financial.decision}`, { name: name(cost.financial.decided_by), when: timeAgo(cost.financial.decided_at, i18n.language) })}
          {cost.financial.note ? ` - ${cost.financial.note}` : ''}
        </p>
      )}
      {waitingFinance && cost.expires_at && <p className="text-sm text-text-secondary">{t('additionalCosts.expires', { date: day(cost.expires_at) })}</p>}
      {cost.withdrawn && <p className="text-sm text-text-secondary">{t('additionalCosts.withdrawn_by', { name: name(cost.withdrawn.by) })}</p>}

      <div className="flex flex-wrap gap-ds-2">
        {waitingConsent && can('additional_costs', 'record_consent') && <Button size="sm" onClick={() => setConsenting(true)}>{t('additionalCosts.consent_action')}</Button>}
        {waitingFinance && can('additional_costs', 'approve') && (
          <>
            <Button size="sm" onClick={() => setDeciding('approved')}>{t('additionalCosts.approve')}</Button>
            <Button size="sm" variant="secondary" onClick={() => setDeciding('rejected')}>{t('additionalCosts.reject')}</Button>
          </>
        )}
        {costsApi.isPending(cost.status) && can('additional_costs', 'request') && (
          <Button size="sm" variant="secondary" isLoading={busy} onClick={() => void withdraw()}>{t('additionalCosts.withdraw')}</Button>
        )}
      </div>

      <RecordConsentDialog
        open={consenting}
        cost={cost}
        onClose={() => setConsenting(false)}
        onSaved={(updated) => {
          setConsenting(false);
          toast.show({ variant: 'success', message: t('additionalCosts.consent_recorded') });
          onChanged(updated);
        }}
      />
      <DecisionDialog
        open={deciding !== null}
        cost={cost}
        decision={deciding ?? 'approved'}
        onClose={() => setDeciding(null)}
        onSaved={(updated) => {
          setDeciding(null);
          toast.show({ variant: 'success', message: t('additionalCosts.decision_recorded') });
          onChanged(updated);
        }}
      />
    </li>
  );
}
