import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Calendar } from 'lucide-react';
import * as patientsApi from '../../../api/patients';
import { isApiError } from '../../../api/client';
import { useDocumentsRefresh } from '../../documents/documents-refresh';
import { useAuth } from '../../../context/AuthContext';
import { usePermissions } from '../../../hooks/usePermissions';
import { useFormatTime } from '../../../utils/time';
import { Alert, Badge, Button, Chip, EmptyState, Skeleton, Timeline, TimelineItem, type TimelineMarker } from '../../ui';
import { dateLocale } from '../../../utils/date';
import { EditedMark } from '../../encounters/EditedMark';
import { ClosedEmptyMark } from '../../encounters/ClosedEmptyMark';
import { visitDocumentsApi } from '../../../api/visit-documents';
import { VisitDocumentDialogs, type VisitDocumentTarget } from '../../visit-documents/VisitDocumentDialogs';

const PAGE = 50;

const markerFor = (status: string | null | undefined): TimelineMarker => {
  switch (status) {
    case 'completed':
    case 'create':
      return 'success';
    case 'scheduled':
    case 'confirmed':
    case 'update':
    case 'read':
      return 'info';
    case 'cancelled':
    case 'no_show':
    case 'delete':
      return 'danger';
    default:
      return 'warning';
  }
};

const badgeVariant = (marker: TimelineMarker) => (marker === 'danger' ? 'danger' : marker === 'success' ? 'success' : marker === 'warning' ? 'warning' : 'info');

const STATUS_NAMESPACE: Record<string, string> = {
  appointment: 'appointments.statuses',
  encounter: 'encounters.statuses',
  treatment_plan: 'treatment_plan.status',
  audit: 'audit.actions',
  document: 'documents.categories',
  perio_exam: 'perio.exam.status',
  // 053 (MVP v1.51 §28 RX20): issued / cancelled prescriptions.
  prescription: 'prescriptions.statuses',
  // v1.63.14 (MVP §29 VD12): issued / cancelled medical reports.
  visit_document: 'visitDocuments.statuses',
};

export interface TimelineTabProps {
  patientId: string;
  /** Appointment items open the appointment dialog (held by the hub). */
  onOpenAppointment: (appointmentId: string) => void;
  /** Document items open the document viewer (held by the hub). */
  onOpenDocument: (documentId: string) => void;
}

/**
 * 021 contracts/ui.md §2 (FR-008, MVP v1.16 §7 rule 11): the unified timeline inside the hub — type chips, pages of
 * 50 with *Load more* (no fixed cap), and every item that has a source opens it. Reloads when a document changes
 * (013 B012-7).
 */
export function TimelineTab({ patientId, onOpenAppointment, onOpenDocument }: TimelineTabProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const navigate = useNavigate();
  const { version: documentsVersion } = useDocumentsRefresh();
  const { user } = useAuth();
  const { canFully } = usePermissions();
  const [types, setTypes] = useState<string[]>([]);
  const [available, setAvailable] = useState<string[]>([]);
  const [items, setItems] = useState<patientsApi.TimelineItemData[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  // v1.63.14: a medical report's *Open* shows the reports of its visit; a change there reloads the timeline.
  const [documentTarget, setDocumentTarget] = useState<VisitDocumentTarget | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const arabic = i18n.language.startsWith('ar');

  const query = useCallback((before?: string) => ({ ...(types.length ? { types } : {}), limit: PAGE, ...(before ? { before } : {}) }), [types]);

  useEffect(() => {
    const seq = ++request.current;
    setLoading(true);
    patientsApi
      .timeline(patientId, query())
      .then((page) => {
        if (seq !== request.current) return;
        setItems(page.items);
        setCursor(page.next_cursor);
        setAvailable(page.types);
        setError(null);
      })
      .catch((err: unknown) => {
        if (seq === request.current) setError(isApiError(err) ? err.message : t('errors.unexpected'));
      })
      .finally(() => {
        if (seq === request.current) setLoading(false);
      });
  }, [patientId, query, documentsVersion, reloadKey, t]);

  const loadMore = async () => {
    if (!cursor) return;
    const seq = request.current;
    setLoadingMore(true);
    try {
      const page = await patientsApi.timeline(patientId, query(cursor));
      if (seq !== request.current) return;
      setItems((prev) => [...prev, ...page.items]);
      setCursor(page.next_cursor);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoadingMore(false);
    }
  };

  const toggle = (type: string) => setTypes((prev) => (prev.includes(type) ? prev.filter((x) => x !== type) : [...prev, type]));

  const titleOf = (item: patientsApi.TimelineItemData) => {
    // 017 R10: a visit with diagnoses names them in its title (the Arabic names in Arabic).
    const params = item.title_params ?? {};
    if (item.title_key === 'timeline.encounter' && params.diagnoses) {
      return t('timeline.encounter_with_diagnoses', { ...params, diagnoses: arabic && params.diagnoses_ar ? params.diagnoses_ar : params.diagnoses });
    }
    // Smoke walk 1 (since 008): the appointment's time in the user's time format, its type by its label.
    if (item.title_key === 'timeline.appointment') {
      return t('timeline.appointment', {
        ...params,
        time: typeof params.time === 'string' ? fmt(params.time) : params.time,
        type: typeof params.type === 'string' ? t(`appointments.types.${params.type}`, { defaultValue: params.type }) : params.type,
      });
    }
    return t(item.title_key, params);
  };

  const openVisitDocument = async (documentId: string) => {
    try {
      const doc = await visitDocumentsApi.get(documentId);
      setDocumentTarget({ kind: doc.kind, encounterId: doc.encounter.id, patientId });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const openerOf = (item: patientsApi.TimelineItemData): (() => void) | null => {
    const id = item.ref?.id;
    if (!id) return null;
    switch (item.type) {
      case 'appointment':
        // 021 US3: with own scope (a doctor) another provider's appointment stays visible as history but does not open —
        // its dialog would answer 404 (the item's actor is the appointment's provider).
        return canFully('appointments', 'read') || item.actor?.id === user?.id ? () => onOpenAppointment(id) : null;
      case 'encounter':
        // v1.29 (audit 2026-10-19, AUD-20): every visit of the patient is listed (clinical continuity); with own scope only
        // the reader's own (or a visit still open in the branch) opens — another provider's record would answer 404.
        return canFully('encounters', 'read') || item.actor?.id === user?.id || item.status === 'in_progress' ? () => navigate(`/encounters/${id}?from=timeline`) : null;
      // 021 FR-032: the plan and the exam offer the way back to this tab.
      case 'treatment_plan':
        return () => navigate(`/treatment-plans/${id}?from=timeline`);
      case 'perio_exam':
        return () => navigate(`/patients/${patientId}/perio/${id}?from=timeline`);
      case 'document':
        return () => onOpenDocument(id);
      case 'visit_document':
        return () => void openVisitDocument(id);
      default:
        return null;
    }
  };

  const statusLabel = (item: patientsApi.TimelineItemData) => {
    const namespace = STATUS_NAMESPACE[item.type];
    return namespace ? t(`${namespace}.${item.status}`, { defaultValue: item.status }) : item.status;
  };

  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language));

  return (
    <div className="space-y-ds-4">
      <div className="flex flex-wrap gap-ds-2" role="group" aria-label={t('hub.timeline.filter')}>
        <Chip pressed={types.length === 0} onClick={() => setTypes([])}>
          {t('hub.timeline.all')}
        </Chip>
        {available.map((type) => (
          <Chip key={type} pressed={types.includes(type)} onClick={() => toggle(type)}>
            {t(`hub.timeline.types.${type}`, { defaultValue: type })}
          </Chip>
        ))}
      </div>

      {error && (
        <Alert variant="error" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      {loading ? (
        <div className="space-y-ds-3">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={<Calendar />} title={t('hub.timeline.empty')} className="py-ds-6" />
      ) : (
        <Timeline>
          {items.map((item) => {
            const marker = markerFor(item.status);
            const open = openerOf(item);
            return (
              <TimelineItem key={`${item.type}:${item.id}`} marker={marker} date={dateFmt(item.date)} title={titleOf(item)}>
                <span className="flex flex-wrap items-center gap-ds-2">
                  {item.description && <span>{item.description}</span>}
                  <Badge variant={badgeVariant(marker)}>{statusLabel(item)}</Badge>
                  <EditedMark at={item.edited?.at} by={item.edited?.by?.name ?? null} reason={item.edited?.reason} />
                  <ClosedEmptyMark at={item.closed_empty?.at} reason={item.closed_empty?.reason} />
                  {open && (
                    <Button variant="ghost" size="sm" className="h-auto p-0 font-normal text-primary underline-offset-2 hover:underline" onClick={open}>
                      {t('hub.timeline.open')}
                    </Button>
                  )}
                </span>
              </TimelineItem>
            );
          })}
        </Timeline>
      )}

      {cursor && !loading && (
        <div className="flex justify-center">
          <Button variant="secondary" size="sm" isLoading={loadingMore} onClick={() => void loadMore()}>
            {t('hub.timeline.load_more')}
          </Button>
        </div>
      )}

      <VisitDocumentDialogs target={documentTarget} onClose={() => setDocumentTarget(null)} onChanged={() => setReloadKey((k) => k + 1)} />
    </div>
  );
}

export default TimelineTab;
