import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import { isApiError } from '../../api/client';
import { prescriptionsApi, type Prescription, type VisitPrescriptions } from '../../api/prescriptions';
import { Alert, EmptyState, useToast } from '../ui';
import { CancelDialog } from './CancelDialog';
import type { VisitDiagnosis } from './DiagnosisChips';
import { IssuedCard } from './IssuedCard';
import { PrescriptionEditor } from './PrescriptionEditor';

export interface PrescriptionPanelProps {
  encounterId: string;
  /** The visit's findings — the diagnosis-kind ones are offered as links (RX5). */
  findings: readonly (VisitDiagnosis & { kind: string })[];
  /** The visit's prescriptions as the page loaded them (the page keeps them for the panel's mark and count). */
  data: VisitPrescriptions;
  onChange: (data: VisitPrescriptions) => void;
  /** *Prescribe* on a diagnosis row: the diagnosis to link (a new nonce each click). */
  prescribeFor: { diagnosisId: string; nonce: number } | null;
  onPrescribeHandled: () => void;
  /** Prescriptions Write on this visit (the Doctor's own visits, Owner and Admin any). */
  canWrite: boolean;
  /** Prescriptions Print. */
  canPrint: boolean;
}

/** Puts `p` in the list (replacing the row with its id) or drops a discarded draft. */
const withRow = (data: VisitPrescriptions, p: Prescription): VisitPrescriptions => ({
  ...data,
  prescriptions: data.prescriptions.some((r) => r.id === p.id) ? data.prescriptions.map((r) => (r.id === p.id ? p : r)) : [...data.prescriptions, p],
});

/**
 * 053 (MVP v1.51 §28, §9 rule 16): the visit's *Prescription* section — right after *Diagnosis*. Several prescriptions per visit
 * (RX4): each draft is an editor, issued and cancelled ones are cards (print, cancel, correct). While the visit takes them (RX2)
 * and the reader may write, a fresh editor waits for the first drug. A closed visit's prescriptions are read-only.
 */
export function PrescriptionPanel({ encounterId, findings, data, onChange, prescribeFor, onPrescribeHandled, canWrite, canPrint }: PrescriptionPanelProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [dialog, setDialog] = useState<{ prescription: Prescription; mode: 'cancel' | 'correct' } | null>(null);
  const [linkFor, setLinkFor] = useState<{ ids: string[]; nonce: number } | null>(null);
  const diagnoses = findings.filter((f) => f.kind === 'diagnosis');
  const writable = canWrite && data.window_open;
  const drafts = data.prescriptions.filter((p) => p.status === 'draft');
  const done = data.prescriptions.filter((p) => p.status !== 'draft');

  // *Prescribe* on a diagnosis row: a draft gets the diagnosis linked; with none, a new editor starts with it.
  useEffect(() => {
    if (!prescribeFor) return;
    onPrescribeHandled();
    if (!writable) return;
    const draft = drafts[0];
    if (!draft) {
      setLinkFor({ ids: [prescribeFor.diagnosisId], nonce: prescribeFor.nonce });
      return;
    }
    const ids = draft.diagnoses.map((d) => d.diagnosis_id);
    if (ids.includes(prescribeFor.diagnosisId)) return;
    prescriptionsApi
      .update(draft.id, draft.updated_at, { diagnosis_ids: [...ids, prescribeFor.diagnosisId] })
      .then((saved) => onChange(withRow(data, saved)))
      .catch((err: unknown) => toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prescribeFor?.nonce]);

  const editorProps = {
    encounterId,
    visitDiagnoses: diagnoses,
    allergies: data.letterhead.patient?.allergies ?? [],
    letterhead: data.letterhead,
    issuer: data.issuer,
    canPrint,
    onSaved: (p: Prescription) => onChange(withRow(data, p)),
    onIssued: (p: Prescription) => onChange(withRow(data, p)),
    onDiscarded: (id: string) => onChange({ ...data, prescriptions: data.prescriptions.filter((p) => p.id !== id) }),
  };

  return (
    <div className="space-y-ds-4" data-testid="prescription-panel">
      {!data.window_open && (
        <Alert variant="info" icon={<Lock className="h-4 w-4" aria-hidden="true" />}>
          {t('prescriptions.panel.window_closed')}
        </Alert>
      )}

      {writable && drafts.map((draft) => <PrescriptionEditor key={draft.id} draft={draft} {...editorProps} />)}
      {writable && drafts.length === 0 && (
        <PrescriptionEditor key={`new-${linkFor?.nonce ?? 0}-${done.length}`} draft={null} initialDiagnosisIds={linkFor?.ids ?? null} {...editorProps} />
      )}

      {done.length === 0 && !writable && drafts.length === 0 && <EmptyState title={t('prescriptions.panel.empty')} className="py-ds-4" />}
      {[...(!writable ? drafts : []), ...done]
        .slice()
        .reverse()
        .map((p) => (
          <IssuedCard
            key={p.id}
            prescription={p}
            letterhead={data.letterhead}
            canPrint={canPrint}
            canWrite={canWrite}
            windowOpen={data.window_open}
            onCancel={(prescription) => setDialog({ prescription, mode: 'cancel' })}
            onCorrect={(prescription) => setDialog({ prescription, mode: 'correct' })}
          />
        ))}

      <CancelDialog
        prescription={dialog?.prescription ?? null}
        mode={dialog?.mode ?? 'cancel'}
        onClose={() => setDialog(null)}
        onCancelled={({ cancelled, draft }) => {
          setDialog(null);
          const next = withRow(data, cancelled);
          onChange(draft ? withRow(next, draft) : next);
          toast.show({ variant: 'success', message: t(draft ? 'prescriptions.panel.corrected_toast' : 'prescriptions.panel.cancelled_toast', { number: cancelled.number }) });
        }}
      />
    </div>
  );
}

export default PrescriptionPanel;
