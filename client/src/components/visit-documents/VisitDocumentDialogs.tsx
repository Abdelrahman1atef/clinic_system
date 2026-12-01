import { lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import * as patientsApi from '../../api/patients';
import { usePermissions } from '../../hooks/usePermissions';
import type { DocumentKind } from './visitDocuments';

// Each dialog is its own chunk; the PDF layer behind them is lazier still (only when something is printed).
const MedicalReportDialog = lazy(() => import('./MedicalReportDialog'));
const ReviewNoticeDialog = lazy(() => import('./ReviewNoticeDialog'));
const DetailedReportDialog = lazy(() => import('./DetailedReportDialog'));

/** What a host (the visit page, a visit row of the patient file, the timeline) opens: one visit's document dialog. */
export interface VisitDocumentTarget {
  kind: DocumentKind;
  encounterId: string;
  patientId: string;
  /** The visit's provider - the follow-up booking starts on their calendar. */
  providerId?: string;
}

export interface VisitDocumentDialogsProps {
  target: VisitDocumentTarget | null;
  onClose: () => void;
  /** A report was issued, cancelled or corrected - the host reads its own list again. */
  onChanged?: () => void;
  /**
   * The visit's own *Book follow-up* (the visit page saves its notes first). Without it the dialog reads the patient and opens the booking the way every other entry
   * does (`/appointments` with the patient, the provider and the follow-up type).
   */
  onBookFollowUp?: () => void | Promise<void>;
}

/** v1.63.14 (MVP §29 VD12): the three dialogs behind the *Documents* menu. */
export function VisitDocumentDialogs({ target, onClose, onChanged, onBookFollowUp }: VisitDocumentDialogsProps) {
  const navigate = useNavigate();
  const { can } = usePermissions();
  if (!target) return null;

  const canBook = can('appointments', 'create');
  const book =
    onBookFollowUp ??
    (async () => {
      const patient = await patientsApi.get(target.patientId);
      navigate('/appointments', { state: { bookPatient: patient, providerId: target.providerId, type: 'follow_up' } });
    });

  return (
    <Suspense fallback={null}>
      {(target.kind === 'medical_report' || target.kind === 'medical_rest_recommendation') && (
        <MedicalReportDialog key={target.kind} kind={target.kind} open encounterId={target.encounterId} patientId={target.patientId} onClose={onClose} onChanged={onChanged} />
      )}
      {target.kind === 'review_notice' && (
        <ReviewNoticeDialog open encounterId={target.encounterId} patientId={target.patientId} onClose={onClose} onBookFollowUp={canBook ? book : undefined} />
      )}
      {target.kind === 'detailed_report' && <DetailedReportDialog open encounterId={target.encounterId} patientId={target.patientId} onClose={onClose} />}
    </Suspense>
  );
}

export default VisitDocumentDialogs;
