import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ABCDE, dermApi, type AbcdeAnswers, type DermAnswer, type Lesion } from '../../api/derm';
import { isApiError } from '../../api/client';
import { localToday } from '../../utils/date';
import { Alert, Button, Input, Modal, SegmentedControl } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { hasWarningSigns } from './flags';

export interface ObservationDialogProps {
  lesion: Lesion;
  encounterId?: string | null;
  onClose: () => void;
  onSaved: (lesion: Lesion) => void;
}

const ANSWERS: readonly DermAnswer[] = ['yes', 'no', 'not_assessed'];
const blank = (): AbcdeAnswers => ({ asymmetry: 'not_assessed', border_irregular: 'not_assessed', colour_varied: 'not_assessed', diameter_6mm: 'not_assessed', evolving: 'not_assessed' });

/** 038 (MVP v1.34 §27.3 DM5, FR-009): a dated look at a lesion — size, the ABCDE answers, dermoscopy and notes. */
export function ObservationDialog({ lesion, encounterId, onClose, onSaved }: ObservationDialogProps) {
  const { t } = useTranslation();
  const [observedOn, setObservedOn] = useState(localToday());
  const [size, setSize] = useState(lesion.size_mm != null ? String(lesion.size_mm) : '');
  const [answers, setAnswers] = useState<AbcdeAnswers>(blank);
  const [dermoscopy, setDermoscopy] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sizeValue = size.trim() === '' ? null : Number(size.replace(',', '.'));
  const warning = hasWarningSigns(answers, sizeValue);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await dermApi.addObservation(lesion.id, {
        observed_on: observedOn,
        size_mm: sizeValue,
        ...answers,
        dermoscopy_note: dermoscopy.trim() || null,
        note: note.trim() || null,
        encounter_id: encounterId ?? null,
      });
      onSaved(res.lesion);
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
      title={t('derm.observation.title', { number: lesion.number })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={busy} onClick={save}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
          <Input name="derm-observed_on" type="date" label={t('derm.observation.observed_on')} value={observedOn} max={localToday()} onChange={(e) => setObservedOn(e.target.value)} />
          <Input name="derm-size_mm" type="number" inputMode="decimal" min={0.1} max={999.9} step={0.1} label={t('derm.fields.size_mm')} value={size} onChange={(e) => setSize(e.target.value)} />
        </div>
        <fieldset className="space-y-ds-3">
          <legend className="text-md font-semibold text-text">{t('derm.observation.abcde')}</legend>
          {ABCDE.map((field) => (
            <SegmentedControl
              key={field}
              name={`abcde-${field}`}
              label={t(`derm.abcde.${field}`)}
              size="sm"
              value={answers[field]}
              onChange={(value) => value && setAnswers((prev) => ({ ...prev, [field]: value }))}
              options={ANSWERS.map((a) => ({ value: a, label: t(`derm.answers.${a}`) }))}
            />
          ))}
        </fieldset>
        {warning && (
          <Alert variant="warning">
            {t('derm.observation.warning_hint')}
          </Alert>
        )}
        <SuggestedTextarea suggestions="derm_notes" name="derm-dermoscopy" label={t('derm.observation.dermoscopy')} value={dermoscopy} maxLength={1000} onValueChange={setDermoscopy} />
        <SuggestedTextarea suggestions="derm_notes" name="derm-note" label={t('derm.fields.note')} value={note} maxLength={1000} onValueChange={setNote} />
      </div>
    </Modal>
  );
}

export default ObservationDialog;
