import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConsentField, StaffConsentMethod } from '../../api/consent';
import { SegmentedControl, Toggle } from '../ui';
import { STAFF_CONSENT_METHODS, type ConsentChoicesValue } from '../messages/consent';

export interface ConsentChoicesProps {
  value: ConsentChoicesValue;
  onChange: (next: ConsentChoicesValue) => void;
  /** Without Patients Update the choices are shown (the defaults) but cannot be changed (US6 scenario 3). */
  readOnly?: boolean;
}

const SERVICE: readonly { field: ConsentField; key: string }[] = [
  { field: 'whatsapp_opt_in', key: 'consent.whatsapp' },
  { field: 'sms_opt_in', key: 'consent.sms' },
  { field: 'email_opt_in', key: 'consent.email' },
];

/**
 * 024 US6 (contracts/ui.md *ConsentChoices*, MVP v1.19 §14 rules 1–2 and 19, FR-027): the patient's communication
 * choices at registration — WhatsApp, SMS and e-mail on, *Marketing messages* off — and, when marketing is ticked, how
 * the patient agreed (*In person* pre-selected). Nothing is saved here: the form hands the values over
 * (`PatientFormExtras.consent`) and *Add patient* records them once the patient exists, only when one differs from the
 * defaults.
 */
export function ConsentChoices({ value, onChange, readOnly = false }: ConsentChoicesProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const set = (field: ConsentField, checked: boolean) => onChange({ ...value, [field]: checked });
  const toggle = (field: ConsentField, key: string) => (
    <Toggle name={`consent_${field}`} label={t(key)} checked={value[field]} disabled={readOnly} onChange={(checked) => set(field, checked)} />
  );

  return (
    <div role="group" aria-labelledby={headingId} className="border-t border-border pt-ds-5" data-testid="consent-choices">
      <h3 id={headingId} className="mb-ds-1 text-md font-semibold text-text">
        {t('consent.title')}
      </h3>
      <p className="mb-ds-4 text-sm text-text-secondary">{t('consent.service_hint')}</p>
      <div className="flex flex-col gap-ds-4">
        <div className="flex flex-wrap gap-x-ds-6 gap-y-ds-2">
          {SERVICE.map(({ field, key }) => (
            <span key={field}>{toggle(field, key)}</span>
          ))}
        </div>
        <div className="flex flex-col gap-ds-2">
          <div className="flex flex-col gap-ds-1">
            {toggle('marketing_opt_in', 'consent.marketing')}
            <span className="text-sm text-text-secondary">{t('consent.marketing_hint')}</span>
          </div>
          {value.marketing_opt_in && (
            <SegmentedControl<StaffConsentMethod>
              name="consent_marketing_method"
              label={t('consent.method.title')}
              value={value.marketing_method}
              disabled={readOnly}
              onChange={(method) => method && onChange({ ...value, marketing_method: method })}
              options={STAFF_CONSENT_METHODS.map((m) => ({ value: m, label: t(`consent.method.${m}`) }))}
            />
          )}
        </div>
        {readOnly && <p className="text-sm text-text-secondary">{t('consent.read_only')}</p>}
      </div>
    </div>
  );
}

export default ConsentChoices;
