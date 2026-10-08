import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as consentApi from '../../api/consent';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { namePair } from '../../utils/names';
import { Alert, Card, Skeleton, Toggle, useToast } from '../ui';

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

  const change = async (field: consentApi.ConsentField, value: boolean) => {
    if (!consent || !editable) return;
    const before = consent;
    setConsent({ ...consent, [field]: value });
    setSaving(true);
    try {
      setConsent(await consentApi.update(patientId, { [field]: value }));
      toast.show({ variant: 'success', message: t('consent.saved') });
    } catch (err) {
      setConsent(before);
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setSaving(false);
    }
  };

  const locale = i18n.language === 'ar' ? 'ar-SA' : 'en-GB';
  const toggle = (field: consentApi.ConsentField, key: string) =>
    consent && <Toggle name={field} label={t(key)} checked={consent[field]} disabled={!editable || saving} onChange={(v) => void change(field, v)} />;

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
          <div className="flex flex-col gap-ds-1 border-t border-border pt-ds-4">
            {toggle('marketing_opt_in', 'consent.marketing')}
            <span className="text-sm text-text-secondary">{t('consent.marketing_hint')}</span>
          </div>
          <p className="text-sm text-text-secondary" data-testid="consent-last-change">
            {consent.recorded && consent.consent_date
              ? t('consent.last_change', {
                  date: new Date(consent.consent_date).toLocaleDateString(locale),
                  user: consent.updated_by ? namePair(consent.updated_by.name, consent.updated_by.name_ar, i18n.language).primary : '—',
                })
              : t('consent.not_recorded')}
          </p>
          {!editable && <p className="text-sm text-text-secondary">{t('consent.read_only')}</p>}
        </div>
      )}
    </Card>
  );
}

export default ConsentCard;
