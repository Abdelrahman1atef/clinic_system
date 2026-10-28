import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../api/client';
import { prescriptionSetsApi, type PrescriptionSet, type SetScope } from '../../api/prescription-sets';
import { Alert, Button, Input, Modal, SegmentedControl, useToast } from '../ui';
import { setItemOfLine, type LineDraft } from './lines';

export interface SaveSetDialogProps {
  open: boolean;
  /** The draft's lines (1–10) — kept with their regimen, without quantities. */
  lines: readonly LineDraft[];
  /** The ICD-10 codes of the diagnoses linked to the draft — the set comes first for visits naming them. */
  diagnosisCodes: readonly string[];
  /** Drug Catalog Write: the set may be the clinic's too. */
  canKeepClinicWide?: boolean;
  onClose: () => void;
  onSaved: (set: PrescriptionSet) => void;
}

const MAX_NAME = 80;

/** Comma or Arabic comma separated codes, upper case, each once. */
const codesOf = (value: string) => [...new Set(value.split(/[,،\s]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];

/**
 * 053 phase 1b (MVP v1.51 §28 RX18): *Save as my set* — the draft's drugs and regimens kept under a name (English, Arabic or both)
 * with the diagnosis codes it is for; the doctor's own set (≤ 50), or — with Drug Catalog Write — the clinic's.
 */
export function SaveSetDialog({ open, lines, diagnosisCodes, canKeepClinicWide = false, onClose, onSaved }: SaveSetDialogProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [name, setName] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [codes, setCodes] = useState(diagnosisCodes.join(', '));
  const [scope, setScope] = useState<SetScope>('personal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!name.trim() && !nameAr.trim()) {
      setError(t('prescriptions.sets.name_required'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await prescriptionSetsApi.create({
        scope,
        name: name.trim() || null,
        name_ar: nameAr.trim() || null,
        diagnosis_codes: codesOf(codes),
        items: lines.map(setItemOfLine),
      });
      toast.show({ variant: 'success', message: t('prescriptions.sets.saved') });
      onSaved(saved);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('prescriptions.sets.save_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button isLoading={busy} onClick={() => void save()} data-testid="save-set">
            {t('prescriptions.sets.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        <p className="text-sm text-text-secondary">{t('prescriptions.sets.save_hint', { count: lines.length })}</p>
        <Input name="set-name" dir="ltr" label={t('prescriptions.sets.name')} value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} />
        <Input name="set-name-ar" dir="rtl" label={t('prescriptions.sets.name_ar')} value={nameAr} maxLength={MAX_NAME} onChange={(e) => setNameAr(e.target.value)} />
        <Input
          name="set-codes"
          dir="ltr"
          label={t('prescriptions.sets.codes')}
          hint={t('prescriptions.sets.codes_hint')}
          value={codes}
          onChange={(e) => setCodes(e.target.value)}
        />
        {canKeepClinicWide && (
          <SegmentedControl<SetScope>
            name="set-scope"
            size="sm"
            label={t('prescriptions.sets.scope')}
            value={scope}
            onChange={(value) => value && setScope(value)}
            options={(['personal', 'clinic'] as const).map((value) => ({ value, label: t(`prescriptions.sets.scopes.${value}`) }))}
          />
        )}
      </div>
    </Modal>
  );
}

export default SaveSetDialog;
