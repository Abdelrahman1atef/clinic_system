import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal, Select, Textarea } from '@clinic/ui';
import * as registryApi from '../../api/registry';
import { SPECIALTY_STATUSES, type Specialty, type SpecialtyStatus } from '../../api/registry';
import { isApiError } from '../../api/client';

const MAX = 500;

/** *Change status*: the new status and a note (required - it is kept in the specialty's history). */
export default function StatusDialog({ specialty, onClose, onSaved }: { specialty: Specialty | null; onClose: () => void; onSaved: (specialty: Specialty) => void }) {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<SpecialtyStatus>('requested');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!specialty) return;
    setStatus(specialty.status);
    setNote('');
    setError(null);
  }, [specialty]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!specialty) return;
    if (note.trim().length < 3) return setError(t('registry.status.note_required'));
    setBusy(true);
    setError(null);
    try {
      onSaved(await registryApi.changeStatus(specialty.id, status, note.trim()));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={specialty !== null}
      onClose={onClose}
      size="sm"
      title={t('registry.status.title', { name: specialty ? (i18n.language === 'ar' ? specialty.name_ar : specialty.name) : '' })}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="specialty-status-form" isLoading={busy} disabled={status === specialty?.status}>
            {t('registry.status.change')}
          </Button>
        </>
      }
    >
      <form id="specialty-status-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {error && <Alert variant="error">{error}</Alert>}
        <p className="text-md text-text-secondary">{t('registry.status.explain')}</p>
        <Select
          name="status"
          label={t('registry.status.new_status')}
          value={status}
          options={SPECIALTY_STATUSES.map((s) => ({ value: s, label: t(`registry.statuses.${s}`) }))}
          onChange={(e) => setStatus(e.target.value as SpecialtyStatus)}
        />
        <Textarea name="note" rows={3} maxLength={MAX} label={t('registry.status.note')} hint={t('registry.status.note_hint', { max: MAX })} value={note} onChange={(e) => setNote(e.target.value)} />
      </form>
    </Modal>
  );
}
