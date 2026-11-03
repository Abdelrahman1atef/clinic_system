import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { microbiologyApi, PANEL_CODES, type MicrobiologySample, type MicrobiologySampleInput, type PanelCode } from '../../api/microbiology';
import { isApiError } from '../../api/client';
import { localToday } from '../../utils/date';
import { Alert, Button, Input, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface MicrobiologyDialogProps {
  patientId: string;
  /** Audit F-005 (D20, spec section 10 P23): given, the dialog corrects this sample instead of recording a new one. */
  sample?: MicrobiologySample;
  onClose: () => void;
  onSaved: () => void;
}

/** 021 US15 (FR-096) — record (or, with `sample`, correct) a microbiology sample: date, sites, laboratory and the 12-species panel. */
export function MicrobiologyDialog({ patientId, sample, onClose, onSaved }: MicrobiologyDialogProps) {
  const { t } = useTranslation();
  const [sampleDate, setSampleDate] = useState(sample ? sample.sample_date.slice(0, 10) : localToday());
  const [sites, setSites] = useState(sample?.sites ?? '');
  const [laboratory, setLaboratory] = useState(sample?.laboratory ?? '');
  const [notes, setNotes] = useState(sample?.notes ?? '');
  const [counts, setCounts] = useState<Partial<Record<PanelCode, number>>>(sample?.counts ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setCount = (code: PanelCode, value: string) => {
    const n = value === '' ? undefined : Math.max(0, Math.min(9, Number(value)));
    setCounts((prev) => {
      const next = { ...prev };
      if (n === undefined || Number.isNaN(n)) delete next[code];
      else next[code] = n;
      return next;
    });
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    const body: MicrobiologySampleInput = { sample_date: sampleDate, sites: sites || null, laboratory: laboratory || null, notes: notes || null, counts };
    try {
      if (sample) await microbiologyApi.update(sample.id, body);
      else await microbiologyApi.create(patientId, body);
      onSaved();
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
      title={sample ? t('perio.micro.edit') : t('perio.micro.add')}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={busy} onClick={save}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        <Input type="date" name="sample_date" label={t('perio.micro.sample_date')} value={sampleDate} max={localToday()} onChange={(e) => setSampleDate(e.target.value)} />
        <Input name="sites" label={t('perio.micro.sites')} value={sites} onChange={(e) => setSites(e.target.value)} />
        <Input name="laboratory" label={t('perio.micro.laboratory')} value={laboratory} onChange={(e) => setLaboratory(e.target.value)} />
        {/* Final walk 2026-10-23: inputs aligned at the bottom of each row — a long name (A. actinomycetemcomitans) wraps
            and used to push its own field below the others; each field named so its label is linked. */}
        <div className="grid grid-cols-3 items-end gap-ds-2 sm:grid-cols-4 [&_label]:break-words [&>*]:min-w-0">
          {PANEL_CODES.map((code) => (
            <Input
              key={code}
              name={`micro_${code}`}
              type="number"
              min={0}
              max={9}
              label={t(`perio.micro.panel.${code}`)}
              value={counts[code] ?? ''}
              onChange={(e) => setCount(code, e.target.value)}
            />
          ))}
        </div>
        <SuggestedTextarea suggestions="perio_notes" name="micro-notes" label={t('perio.micro.notes')} value={notes} onValueChange={setNotes} />
      </div>
    </Modal>
  );
}

export default MicrobiologyDialog;
