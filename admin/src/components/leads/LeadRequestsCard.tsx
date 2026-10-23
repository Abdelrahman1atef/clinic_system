import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Input, Select, Toggle } from '@clinic/ui';
import * as leadsApi from '../../api/leads';
import * as registryApi from '../../api/registry';
import type { LeadRequest } from '../../api/leads';
import type { Specialty } from '../../api/registry';
import { isApiError } from '../../api/client';

const flatten = (rows: Specialty[]): Specialty[] => rows.flatMap((s) => [s, ...flatten(s.children ?? [])]);

/** Specialty requests of a lead (one per specialty; a repeat is recorded as an event) and the form to add one. */
export default function LeadRequestsCard({ leadId, requests, editable, onChanged }: { leadId: string; requests: LeadRequest[]; editable: boolean; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [specialtyId, setSpecialtyId] = useState('');
  const [freeText, setFreeText] = useState('');
  const [design, setDesign] = useState(false);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!editable) return;
    registryApi
      .specialties()
      .then((tree) => setSpecialties(flatten(tree)))
      .catch(() => setSpecialties([]));
  }, [editable]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!specialtyId && !freeText.trim()) return setError(t('leads.requests.required'));
    setBusy(true);
    setError(null);
    try {
      await leadsApi.addRequest(leadId, { specialty_id: specialtyId || undefined, free_text: freeText.trim() || undefined, design_partner_interest: design, notify_on_progress: notify });
      setSpecialtyId('');
      setFreeText('');
      setDesign(false);
      setNotify(false);
      onChanged();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t('leads.requests.title')}>
      {requests.length === 0 && <p className="text-md text-text-secondary">{t('leads.requests.none')}</p>}
      <ul className="space-y-ds-2" data-testid="lead-requests">
        {requests.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-ds-2">
            <span>{r.specialty ? (i18n.language === 'ar' ? r.specialty.name_ar : r.specialty.name) : r.free_text || t('leads.erased')}</span>
            {r.design_partner_interest && <Badge variant="primary">{t('leads.requests.design_partner')}</Badge>}
            {r.notify_on_progress && <Badge variant="info">{t('leads.requests.notify')}</Badge>}
          </li>
        ))}
      </ul>
      {editable && (
        <form onSubmit={submit} className="mt-ds-4 space-y-ds-3" noValidate>
          {error && <Alert variant="error">{error}</Alert>}
          <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
            <Select
              name="request_specialty"
              label={t('leads.create.specialty')}
              placeholder={t('leads.requests.other')}
              value={specialtyId}
              options={specialties.map((s) => ({ value: s.id, label: i18n.language === 'ar' ? s.name_ar : s.name }))}
              onChange={(e) => setSpecialtyId(e.target.value)}
            />
            <Input name="request_free_text" label={t('leads.requests.free_text')} maxLength={200} value={freeText} onChange={(e) => setFreeText(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-ds-4">
            <Toggle name="request_design" label={t('leads.requests.design_partner')} checked={design} onChange={setDesign} />
            <Toggle name="request_notify" label={t('leads.requests.notify')} checked={notify} onChange={setNotify} />
          </div>
          <Button type="submit" size="sm" isLoading={busy}>
            {t('leads.requests.add')}
          </Button>
        </form>
      )}
    </Card>
  );
}
