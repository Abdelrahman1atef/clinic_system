import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as consentApi from '../../api/consent';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { namePair } from '../../utils/names';
import { Alert, Card, SegmentedControl, Skeleton, Toggle, useToast } from '../ui';
import { DEFAULT_CONSENT_METHOD, STAFF_CONSENT_METHODS, isStaffMethod, marketingLineKey } from './consent';
import { dateLocale } from '../../utils/date';

export interface ConsentCardProps {
  patientId: string;
}

/** The service channels (§13 rule 13) — marketing (§14) is its own, separately labelled switch. */
const SERVICE: readonly { field: consentApi.ConsentField; key: string }[] = [
  { field: 'whatsapp_opt_in', key: 'consent.whatsapp' },
  { field: 'sms_opt_in', key: 'consent.sms' },
  { field: 'email_opt_in', key: 'consent.email' },
];

/**
 * 023 US5 (contracts/ui.md *ConsentCard*, MVP v1.18 §13 rule 13, §14 rules 1–2): the patient's communication
 * preferences — WhatsApp, SMS and e-mail for service messages, and marketing apart. Each switch saves on change
 * (`PUT /patients/:id/consent`); the card says when and by whom they were last changed, or that the defaults apply.
 * Without Patients Update the switches are read-only.
 * 024 US6/US7 (MVP v1.19 §14 rules 19–20, research R15): while marketing is on, how the patient agreed (*In person* — the
 * default a switch-on records —, *By phone*, *Signed form*); choosing another method re-saves it, and switching marketing
 * off records the withdrawal with the method shown. The marketing line says how, when and by whom it was last given or
 * withdrawn — or that the patient stopped it by a WhatsApp reply.
 */
export function ConsentCard({ patientId }: ConsentCardProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const editable = can('patients', 'update');
  const serviceId = useId();
  const [consent, setConsent] = useState<consentApi.Consent | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    consentApi
      .get(patientId)
      .then((value) => {
        if (!cancelled) setConsent(value);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(isApiError(err) ? err.message : '');
      });
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  const save = async (input: consentApi.ConsentInput) => {
    if (!consent || !editable) return;
    const before = consent;
    setConsent({ ...consent, ...input });
    setSaving(true);
    try {
      setConsent(await consentApi.update(patientId, input));
      toast.show({ variant: 'success', message: t('consent.saved') });
    } catch (err) {
      setConsent(before);
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setSaving(false);
    }
  };

  /** The method shown while marketing is on (none for a record from before 024). */
  const method = consent && isStaffMethod(consent.marketing_method) ? consent.marketing_method : null;

  /** Rule 19: switching on records *in person* (changed with the method control); switching off, the method shown. */
  const changeMarketing = (on: boolean) => void save({ marketing_opt_in: on, marketing_method: on ? DEFAULT_CONSENT_METHOD : (method ?? DEFAULT_CONSENT_METHOD) });

  const changeMethod = (next: consentApi.StaffConsentMethod | null) => {
    if (next && next !== method) void save({ marketing_method: next });
  };

  const locale = dateLocale(i18n.language);
  const userName = (person: consentApi.Consent['updated_by']) => (person ? namePair(person.name, person.name_ar, i18n.language).primary : '—');
  const saveFlag = (field: consentApi.ConsentField, value: boolean) => {
    const input: consentApi.ConsentInput = {};
    input[field] = value;
    void save(input);
  };
  const toggle = (field: consentApi.ConsentField, key: string, onChange = (v: boolean) => saveFlag(field, v)) =>
    consent && <Toggle name={field} label={t(key)} checked={consent[field]} disabled={!editable || saving} onChange={onChange} />;

  const lineKey = consent && !saving ? marketingLineKey(consent) : null;

  return (
    <Card title={t('consent.title')} data-testid="consent-card">
      {loadError !== null && <Alert variant="error">{loadError || t('errors.unexpected')}</Alert>}
      {!consent && loadError === null && <Skeleton variant="block" />}
      {consent && (
        <div className="flex flex-col gap-ds-4">
          <div role="group" aria-labelledby={serviceId} className="flex flex-col gap-ds-2">
            <span id={serviceId} className="text-sm text-text-secondary">{t('consent.service_hint')}</span>
            <div className="flex flex-wrap gap-x-ds-6 gap-y-ds-2">{SERVICE.map(({ field, key }) => <span key={field}>{toggle(field, key)}</span>)}</div>
          </div>
          <div className="flex flex-col gap-ds-2 border-t border-border pt-ds-4">
            <div className="flex flex-col gap-ds-1">
              {toggle('marketing_opt_in', 'consent.marketing', changeMarketing)}
              <span className="text-sm text-text-secondary">{t('consent.marketing_hint')}</span>
            </div>
            {consent.marketing_opt_in && (
              <SegmentedControl
                name="marketing_method"
                label={t('consent.method.title')}
                hint={editable ? t('consent.method.card_hint') : undefined}
                value={method}
                disabled={!editable || saving}
                onChange={changeMethod}
                options={STAFF_CONSENT_METHODS.map((m) => ({ value: m, label: t(`consent.method.${m}`) }))}
              />
            )}
            {lineKey && consent.marketing_changed_at && (
              <p className="text-sm text-text" data-testid="consent-marketing-line">
                {t(lineKey, { date: new Date(consent.marketing_changed_at).toLocaleDateString(locale), user: userName(consent.marketing_changed_by) })}
              </p>
            )}
          </div>
          <p className="text-sm text-text-secondary" data-testid="consent-last-change">
            {consent.recorded && consent.consent_date
              ? t('consent.last_change', { date: new Date(consent.consent_date).toLocaleDateString(locale), user: userName(consent.updated_by) })
              : t('consent.not_recorded')}
          </p>
          {!editable && <p className="text-sm text-text-secondary">{t('consent.read_only')}</p>}
        </div>
      )}
    </Card>
  );
}

export default ConsentCard;
