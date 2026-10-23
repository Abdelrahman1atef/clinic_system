import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BIOPSY_METHODS, INFORMED_HOW, MARGINS, dermApi, type Biopsy, type BiopsyMethod, type InformedHow, type Lesion, type Margins } from '../../api/derm';
import { isApiError } from '../../api/client';
import * as catalogApi from '../../api/clinical-catalog';
import type { CatalogItem } from '../../api/clinical-catalog';
import { localToday } from '../../utils/date';
import { Alert, Button, Combobox, Input, Modal, SegmentedControl } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

/** 038 (MVP v1.34 §27.3 DM7): a biopsy is recorded, then its result, then that the patient was told — or it is cancelled. */

interface Shell {
  title: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: () => void;
  saveLabel?: string;
  children: React.ReactNode;
}

function DialogShell({ title, busy, error, onClose, onSave, saveLabel, children }: Shell) {
  const { t } = useTranslation();
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={busy} onClick={onSave}>{saveLabel ?? t('common.save')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        {children}
      </div>
    </Modal>
  );
}

const useSave = () => {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
};

export function BiopsyDialog({ lesion, encounterId, onClose, onSaved }: { lesion: Lesion; encounterId?: string | null; onClose: () => void; onSaved: (b: Biopsy) => void }) {
  const { t } = useTranslation();
  const [takenOn, setTakenOn] = useState(localToday());
  const [method, setMethod] = useState<BiopsyMethod>('punch');
  const [laboratory, setLaboratory] = useState('');
  const [label, setLabel] = useState('');
  const { busy, error, run } = useSave();
  return (
    <DialogShell
      title={t('derm.biopsy.new_title', { number: lesion.number })}
      busy={busy}
      error={error}
      onClose={onClose}
      onSave={() =>
        run(async () =>
          onSaved(await dermApi.addBiopsy(lesion.id, { taken_on: takenOn, method, laboratory: laboratory.trim() || null, specimen_label: label.trim() || null, encounter_id: encounterId ?? null })),
        )
      }
    >
      <Input name="derm-taken_on" type="date" label={t('derm.biopsy.taken_on')} value={takenOn} max={localToday()} onChange={(e) => setTakenOn(e.target.value)} />
      <SegmentedControl name="biopsy-method" label={t('derm.biopsy.method')} value={method} onChange={(v) => v && setMethod(v)} options={BIOPSY_METHODS.map((m) => ({ value: m, label: t(`derm.methods.${m}`) }))} wrap />
      <Input name="derm-laboratory" label={t('derm.biopsy.laboratory')} value={laboratory} maxLength={150} onChange={(e) => setLaboratory(e.target.value)} />
      <Input name="derm-specimen_label" label={t('derm.biopsy.specimen_label')} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
      <p className="text-sm text-text-secondary">{t('derm.biopsy.tracking_hint')}</p>
    </DialogShell>
  );
}

export function BiopsyResultDialog({ biopsy, onClose, onSaved }: { biopsy: Biopsy; onClose: () => void; onSaved: (b: Biopsy) => void }) {
  const { t, i18n } = useTranslation();
  const [resultedOn, setResultedOn] = useState(localToday());
  const [item, setItem] = useState<CatalogItem | null>(null);
  const [text, setText] = useState('');
  const [margins, setMargins] = useState<Margins | null>(null);
  const { busy, error, setError, run } = useSave();
  const nameOf = (c: CatalogItem) => (i18n.language === 'ar' ? c.name_ar || c.name : c.name);
  return (
    <DialogShell
      title={t('derm.biopsy.result_title')}
      busy={busy}
      error={error}
      onClose={onClose}
      onSave={() => {
        if (!margins) {
          setError(t('derm.biopsy.margins_required'));
          return;
        }
        if (!item && !text.trim()) {
          setError(t('derm.biopsy.diagnosis_required'));
          return;
        }
        void run(async () => onSaved(await dermApi.recordResult(biopsy.id, { resulted_on: resultedOn, diagnosis_item_id: item?.id ?? null, diagnosis_text: text.trim() || null, margins })));
      }}
    >
      <Input name="derm-resulted_on" type="date" label={t('derm.biopsy.resulted_on')} value={resultedOn} min={biopsy.taken_on} max={localToday()} onChange={(e) => setResultedOn(e.target.value)} />
      <Combobox<CatalogItem>
        name="biopsy-diagnosis"
        label={t('derm.biopsy.diagnosis')}
        placeholder={t('derm.biopsy.diagnosis_search')}
        loadOptions={(q) => catalogApi.search(q, 'diagnosis')}
        getKey={(c) => c.id}
        renderOption={(c) => (
          <span>
            {c.code && <span className="me-ds-2 font-mono text-text-secondary">{c.code}</span>}
            {nameOf(c)}
          </span>
        )}
        onSelect={(c) => setItem(c)}
        footer={(q) => (q.trim() ? { label: t('derm.biopsy.use_text', { text: q.trim() }), onSelect: () => setText(q.trim()) } : null)}
      />
      {item && (
        <p className="text-sm text-text">
          {t('derm.biopsy.chosen')}: {item.code ? `${item.code} · ` : ''}
          {nameOf(item)}{' '}
          <Button variant="ghost" size="sm" onClick={() => setItem(null)}>{t('derm.biopsy.clear_choice')}</Button>
        </p>
      )}
      <SuggestedTextarea suggestions="derm_notes" name="derm-diagnosis_text" label={t('derm.biopsy.diagnosis_text')} value={text} maxLength={300} onValueChange={setText} />
      <SegmentedControl name="biopsy-margins" label={t('derm.biopsy.margins')} value={margins} onChange={setMargins} options={MARGINS.map((m) => ({ value: m, label: t(`derm.margins.${m}`) }))} />
    </DialogShell>
  );
}

export function BiopsyNotifyDialog({ biopsy, onClose, onSaved }: { biopsy: Biopsy; onClose: () => void; onSaved: (b: Biopsy) => void }) {
  const { t } = useTranslation();
  const [on, setOn] = useState(localToday());
  const [how, setHow] = useState<InformedHow | null>(null);
  const { busy, error, setError, run } = useSave();
  return (
    <DialogShell
      title={t('derm.biopsy.notify_title')}
      busy={busy}
      error={error}
      onClose={onClose}
      onSave={() => {
        if (!how) {
          setError(t('derm.biopsy.how_required'));
          return;
        }
        void run(async () => onSaved(await dermApi.recordNotified(biopsy.id, { patient_informed_on: on, patient_informed_how: how })));
      }}
    >
      <Input name="derm-informed_on" type="date" label={t('derm.biopsy.informed_on')} value={on} min={biopsy.resulted_on ?? undefined} max={localToday()} onChange={(e) => setOn(e.target.value)} />
      <SegmentedControl name="biopsy-how" label={t('derm.biopsy.informed_how')} value={how} onChange={setHow} options={INFORMED_HOW.map((h) => ({ value: h, label: t(`derm.informed.${h}`) }))} />
    </DialogShell>
  );
}

export function BiopsyCancelDialog({ biopsy, onClose, onSaved }: { biopsy: Biopsy; onClose: () => void; onSaved: (b: Biopsy) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const { busy, error, setError, run } = useSave();
  return (
    <DialogShell
      title={t('derm.biopsy.cancel_title')}
      busy={busy}
      error={error}
      saveLabel={t('derm.biopsy.cancel_confirm')}
      onClose={onClose}
      onSave={() => {
        if (reason.trim().length < 3) {
          setError(t('derm.biopsy.reason_required'));
          return;
        }
        void run(async () => onSaved(await dermApi.cancelBiopsy(biopsy.id, reason.trim())));
      }}
    >
      <SuggestedTextarea suggestions="cancellation_reason" name="derm-reason" label={t('derm.biopsy.reason')} value={reason} maxLength={300} onValueChange={setReason} />
    </DialogShell>
  );
}

/** The lesion's biopsies with the next action of each (the follow-up list shows the same open ones clinic-wide). */
export function BiopsyStatusText({ biopsy }: { biopsy: Biopsy }) {
  const { t, i18n } = useTranslation();
  if (biopsy.status === 'cancelled') return <span>{t('derm.biopsy.state_cancelled', { reason: biopsy.cancel_reason ?? '' })}</span>;
  if (biopsy.status === 'awaiting_result') return <span>{t('derm.biopsy.state_awaiting', { date: biopsy.taken_on })}</span>;
  const diagnosis = biopsy.diagnosis ? (i18n.language === 'ar' && biopsy.diagnosis.name_ar) || biopsy.diagnosis.name : '';
  return (
    <span>
      {t('derm.biopsy.state_resulted', { diagnosis, margins: biopsy.margins ? t(`derm.margins.${biopsy.margins}`) : '' })}
      {' · '}
      {biopsy.patient_informed_on ? t('derm.biopsy.state_told', { date: biopsy.patient_informed_on, how: biopsy.patient_informed_how ? t(`derm.informed.${biopsy.patient_informed_how}`) : '' }) : t('derm.biopsy.state_to_tell')}
    </span>
  );
}

