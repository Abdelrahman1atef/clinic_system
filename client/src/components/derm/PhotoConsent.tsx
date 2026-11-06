import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dermApi, type Consent } from '../../api/derm';
import { isApiError } from '../../api/client';
import { localToday } from '../../utils/date';
import { Alert, Badge, Button, Card, Checkbox, Input, Modal } from '../ui';

/** 038 (MVP v1.34 §27.3 DM6, FR-019): the patient's photo consent — three separate choices, withdrawable. */

export function PhotoConsentDialog({ patientId, onClose, onSaved }: { patientId: string; onClose: () => void; onSaved: (c: Consent) => void }) {
  const { t } = useTranslation();
  const [record, setRecord] = useState(true);
  const [teaching, setTeaching] = useState(false);
  const [publication, setPublication] = useState(false);
  const [on, setOn] = useState(localToday());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await dermApi.recordConsent(patientId, { clinical_record: record, teaching, publication, consented_on: on }));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={t('derm.consent.record_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={busy} onClick={save}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        <Checkbox label={t('derm.consent.clinical_record')} hint={t('derm.consent.clinical_record_hint')} checked={record} onChange={(e) => setRecord(e.target.checked)} />
        <Checkbox label={t('derm.consent.teaching')} hint={t('derm.consent.teaching_hint')} checked={teaching} onChange={(e) => setTeaching(e.target.checked)} />
        <Checkbox label={t('derm.consent.publication')} hint={t('derm.consent.publication_hint')} checked={publication} onChange={(e) => setPublication(e.target.checked)} />
        <Input name="derm-consented_on" type="date" label={t('derm.consent.consented_on')} value={on} max={localToday()} onChange={(e) => setOn(e.target.value)} />
      </div>
    </Modal>
  );
}

export interface PhotoConsentCardProps {
  patientId: string;
  consent: Consent | null;
  canRecord: boolean;
  onChanged: () => void;
  onPrintForm?: () => void;
}

export function PhotoConsentCard({ patientId, consent, canRecord, onChanged, onPrintForm }: PhotoConsentCardProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const yesNo = (v: boolean) => (v ? t('derm.consent.yes') : t('derm.consent.no'));

  const withdraw = async () => {
    if (!consent) return;
    setBusy(true);
    setError(null);
    try {
      await dermApi.withdrawConsent(consent.id, localToday());
      onChanged();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <div className="space-y-ds-3">
        <div className="flex flex-wrap items-center justify-between gap-ds-2">
          <h3 className="text-md font-semibold text-text">{t('derm.consent.title')}</h3>
          {consent?.allows_photos ? <Badge variant="success">{t('derm.consent.allows')}</Badge> : <Badge variant="warning">{consent?.withdrawn_on ? t('derm.consent.withdrawn') : consent && !consent.clinical_record ? t('derm.consent.refused') : t('derm.consent.none')}</Badge>}
        </div>
        {error && <Alert variant="error">{error}</Alert>}
        {consent ? (
          <dl className="grid grid-cols-2 gap-x-ds-4 gap-y-ds-1 text-sm">
            <dt className="text-text-secondary">{t('derm.consent.clinical_record')}</dt>
            <dd>{yesNo(consent.clinical_record)}</dd>
            <dt className="text-text-secondary">{t('derm.consent.teaching')}</dt>
            <dd>{yesNo(consent.teaching)}</dd>
            <dt className="text-text-secondary">{t('derm.consent.publication')}</dt>
            <dd>{yesNo(consent.publication)}</dd>
            <dt className="text-text-secondary">{t('derm.consent.consented_on')}</dt>
            <dd>
              {consent.consented_on}
              {consent.verbal && ` · ${t('derm.consent.verbal')}`}
            </dd>
            {consent.withdrawn_on && (
              <>
                <dt className="text-text-secondary">{t('derm.consent.withdrawn_on')}</dt>
                <dd>{consent.withdrawn_on}</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="text-sm text-text-secondary">{t('derm.consent.none_hint')}</p>
        )}
        <div className="flex flex-wrap gap-ds-2">
          {canRecord && <Button size="sm" onClick={() => setOpen(true)}>{consent ? t('derm.consent.record_new') : t('derm.consent.record')}</Button>}
          {canRecord && consent && !consent.withdrawn_on && (
            <Button size="sm" variant="secondary" isLoading={busy} onClick={withdraw}>{t('derm.consent.withdraw')}</Button>
          )}
          {onPrintForm && <Button size="sm" variant="ghost" onClick={onPrintForm}>{t('derm.consent.print_form')}</Button>}
        </div>
      </div>
      {open && (
        <PhotoConsentDialog
          patientId={patientId}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onChanged();
          }}
        />
      )}
    </Card>
  );
}
