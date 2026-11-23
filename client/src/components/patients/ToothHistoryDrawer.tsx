import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Activity, CircleDot, ClipboardList, FileText, History as HistoryIcon, Search, Stethoscope, Wrench } from 'lucide-react';
import * as patientsApi from '../../api/patients';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { TEETH, siteCounterpart, toothLabelOf, type LabelMode } from '../dental/teeth';
import { conditionName, surfacesText } from '../dental/chartText';
import { DocumentViewer } from '../documents/DocumentViewer';
import { useDocumentsRefresh } from '../documents/documents-refresh';
import { Alert, Badge, Button, Chip, EmptyState, Modal, Skeleton, type BadgeVariant } from '../ui';
import { dateLocale } from '../../utils/date';

export interface ToothHistoryDrawerProps {
  open: boolean;
  patientId: string;
  /** The stored tooth number (Universal 1–32, FDI 51–85); null keeps the sheet closed. */
  toothNumber: number | null;
  onClose: () => void;
}

type Entry = patientsApi.ToothHistoryEntry;
type Kind = patientsApi.ToothHistoryKind;

const ICONS: Record<Kind, typeof Activity> = {
  status: Activity,
  conditions: CircleDot,
  procedures: Wrench,
  findings: Search,
  plans: ClipboardList,
  perio: Stethoscope,
  documents: FileText,
};

const TREND_VARIANT: Record<patientsApi.ToothTrend, BadgeVariant> = { improved: 'success', stable: 'neutral', worse: 'danger' };

const linkClass = 'text-sm text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** The calendar day of a timestamp in the browser's time zone — entries are grouped by it. */
const dayOf = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/**
 * 021 contracts/ui.md §3 (FR-012–FR-015, MVP v1.16 §7 rule 10): everything recorded about one tooth in a side sheet —
 * kind chips, entries grouped by day (newest first), each with a one-line description in the user's notation and a
 * link to the visit, plan, exam or document it came from. A primary tooth and its permanent successor share a site:
 * the other tooth's records are listed too, labelled with that tooth.
 */
export function ToothHistoryDrawer({ open, patientId, toothNumber, onClose }: ToothHistoryDrawerProps) {
  const { t } = useTranslation();
  const [labelMode] = useToothLabelMode();
  const { bump } = useDocumentsRefresh();
  const [documentId, setDocumentId] = useState<string | null>(null);

  if (toothNumber == null) return null;

  return (
    <>
      <Modal open={open} onClose={onClose} variant="sheet" size="md" title={t('toothHistory.title', { label: toothLabelOf(toothNumber, labelMode) })}>
        {/* Keyed by tooth: another tooth starts from a fresh read with no filter. */}
        <HistoryBody key={`${patientId}:${toothNumber}`} patientId={patientId} toothNumber={toothNumber} labelMode={labelMode} onClose={onClose} onOpenDocument={setDocumentId} />
      </Modal>
      {/* Opened over the sheet; closing it returns to the history. */}
      <DocumentViewer documentId={documentId} onClose={() => setDocumentId(null)} onChanged={() => bump()} labelMode={labelMode} />
    </>
  );
}

interface HistoryBodyProps {
  patientId: string;
  toothNumber: number;
  labelMode: LabelMode;
  onClose: () => void;
  onOpenDocument: (documentId: string) => void;
}

/** The sheet's content: read once when it mounts (the sheet's content mounts each time it opens). */
function HistoryBody({ patientId, toothNumber, labelMode, onClose, onOpenDocument }: HistoryBodyProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [history, setHistory] = useState<patientsApi.ToothHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kinds, setKinds] = useState<Kind[]>([]);
  const arabic = i18n.language.startsWith('ar');
  const locale = dateLocale(i18n.language);

  useEffect(() => {
    let live = true;
    patientsApi
      .toothHistory(patientId, toothNumber)
      .then((result) => live && setHistory(result))
      .catch((err: unknown) => live && setError(isApiError(err) ? err.message : ''));
    return () => {
      live = false;
    };
  }, [patientId, toothNumber]);

  const loading = history === null && error === null;

  const shown = useMemo(() => (history?.entries ?? []).filter((entry) => kinds.length === 0 || kinds.includes(entry.kind)), [history, kinds]);

  const groups = useMemo(() => {
    const out: { day: string; label: string; entries: Entry[] }[] = [];
    for (const entry of shown) {
      const day = dayOf(entry.occurred_at);
      const last = out[out.length - 1];
      if (last?.day === day) last.entries.push(entry);
      else out.push({ day, label: new Date(entry.occurred_at).toLocaleDateString(locale), entries: [entry] });
    }
    return out;
  }, [shown, locale]);

  const tooth = (n: number) => toothLabelOf(n, labelMode);
  const counterpart = siteCounterpart(toothNumber);
  const toggle = (kind: Kind) => setKinds((prev) => (prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind]));
  const dateOnly = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString(locale);
  const arrow = (from: string, to: string) => t('toothHistory.change', { from, to });
  /** A tooth-record value in words (021 US6 missing-tooth detail, US7 mobility and orthodontic markers). */
  const fieldValue = (field: string, value: unknown): string => {
    if (value === null || value === undefined || value === '') return '—';
    switch (field) {
      case 'missing_detail': return t(`dental.missingDetail.${String(value)}`);
      case 'ortho_appliance': return t(`dental.ortho.appliances.${String(value)}`);
      case 'ortho_drift': return t(`dental.ortho.drifts.${String(value)}`);
      case 'ortho_vertical': return t(`dental.ortho.verticals.${String(value)}`);
      case 'ortho_rotated': return t(value === true ? 'common.yes' : 'common.no');
      default: return String(value);
    }
  };

  /** The main line and the secondary details of an entry, and its badges. */
  const describe = (entry: Entry): { line: string; details?: string; badges: ReactNode[] } => {
    switch (entry.kind) {
      case 'status': {
        const lines = Object.entries(entry.data.changes).map(([field, change]) =>
          field === 'status'
            ? t('toothHistory.status_line', { change: arrow(t(`dental.tooth_status.${change.before}`), t(`dental.tooth_status.${change.after}`)) })
            : t('toothHistory.field_line', { field: t(`toothHistory.fields.${field}`, { defaultValue: field }), change: arrow(fieldValue(field, change.before), fieldValue(field, change.after)) })
        );
        const by = entry.data.by ? (arabic && entry.data.by.name_ar ? entry.data.by.name_ar : entry.data.by.name) : null;
        return { line: lines.join(' · '), details: by ? t('toothHistory.by', { name: by }) : undefined, badges: [] };
      }
      case 'conditions': {
        const d = entry.data;
        // 021 US5 (FR-035): the condition with its detail, and each surface with its ICDAS / depth.
        const condition = conditionName(d, t);
        const line =
          d.event === 'recorded'
            ? t('toothHistory.condition.recorded', { condition })
            : d.from
              ? t('toothHistory.condition.changed', { condition, change: arrow(t(`dental.condition_status.${d.from}`), t(`dental.condition_status.${d.to}`)) })
              : t('toothHistory.condition.became', { condition, status: t(`dental.condition_status.${d.to}`) });
        const details = [surfacesText(d, t) || null, t(`dental.condition_severity.${d.severity}`), d.description].filter(Boolean).join(' · ');
        const badges = d.event === 'recorded' ? [<Badge key="status" variant="secondary">{t(`dental.condition_status.${d.status}`)}</Badge>] : [];
        return { line, details, badges };
      }
      case 'procedures': {
        const d = entry.data;
        // 021 US6: the listed material by name (free text from before as recorded) and a filling's pin.
        const material = d.material_code ? t(`dental.material.${d.material_code}`) : d.material;
        const details = [
          t(`dental.procedure_kind.${d.kind}`, { defaultValue: d.kind }), material, d.parapulpal_pin ? t('dental.kind.parapulpal_pin') : null, d.shade,
          d.surfaces.length ? d.surfaces.join(', ') : null,
        ].filter(Boolean).join(' · ');
        const badges: ReactNode[] = [];
        if (d.status === 'cancelled') badges.push(<Badge key="cancelled" variant="danger">{t('encounter.procedure.status_cancelled')}</Badge>);
        if (d.covered) badges.push(<Badge key="covered" variant="info">{t('toothHistory.covered')}</Badge>);
        return { line: d.name, details, badges };
      }
      case 'findings': {
        const d = entry.data;
        const badges: ReactNode[] = [];
        if (d.certainty) badges.push(<Badge key="certainty" variant={d.certainty === 'confirmed' ? 'info' : 'warning'}>{t(`encounter.findings.certainty.${d.certainty}`)}</Badge>);
        if (d.encounter_status === 'cancelled') badges.push(<Badge key="visit" variant="danger">{t('toothHistory.visit_cancelled')}</Badge>);
        // A finding about several teeth names them all, in the user's notation.
        if (d.tooth_numbers.length > 1) {
          badges.push(
            <span key="teeth" className="text-sm text-text-secondary">
              {t('toothHistory.teeth', { teeth: d.tooth_numbers.map(tooth).join(', ') })}
            </span>
          );
        }
        return { line: arabic && d.name_ar ? d.name_ar : d.name, details: d.code ?? undefined, badges };
      }
      case 'plans': {
        const d = entry.data;
        const details = [d.dental_kind ? t(`dental.procedure_kind.${d.dental_kind}`, { defaultValue: d.dental_kind }) : null, d.surfaces.length ? d.surfaces.join(', ') : null, d.plan_title]
          .filter(Boolean)
          .join(' · ');
        const badges: ReactNode[] = [<Badge key="item" variant={d.status === 'cancelled' ? 'danger' : d.status === 'completed' ? 'success' : 'secondary'}>{t(`treatment_plan.item_status.${d.status}`)}</Badge>];
        if (d.plan_status === 'cancelled' && d.status !== 'cancelled') badges.push(<Badge key="plan" variant="danger">{t('toothHistory.plan_cancelled')}</Badge>);
        return { line: d.name, details, badges };
      }
      case 'perio': {
        const d = entry.data;
        const parts = [
          d.max_pd != null ? t('toothHistory.perio.pd', { value: d.max_pd }) : null,
          d.measured_sites > 0 ? t('toothHistory.perio.bop', { bleeding: d.bleeding_sites, sites: d.measured_sites }) : null,
          d.suppuration_sites > 0 ? t('toothHistory.perio.sup', { value: d.suppuration_sites }) : null,
          d.mobility != null ? t('toothHistory.perio.mobility', { value: d.mobility }) : null,
          d.furcation != null ? t('toothHistory.perio.furcation', { value: d.furcation }) : null,
          d.max_recession != null ? t('toothHistory.perio.recession', { value: d.max_recession }) : null,
        ].filter(Boolean);
        const badges: ReactNode[] = [];
        if (entry.trend) badges.push(<Badge key="trend" variant={TREND_VARIANT[entry.trend]}>{t(`toothHistory.trend.${entry.trend}`)}</Badge>);
        if (d.implant) badges.push(<Badge key="implant" variant="secondary">{t('toothHistory.perio.implant')}</Badge>);
        const details = d.previous ? t('toothHistory.perio.since', { date: dateOnly(d.previous.exam_date) }) : undefined;
        return { line: parts.join(' · '), details, badges };
      }
      case 'documents': {
        const d = entry.data;
        const badges: ReactNode[] = [];
        if (d.archived) badges.push(<Badge key="archived" variant="secondary">{t('toothHistory.archived')}</Badge>);
        if (d.is_private) badges.push(<Badge key="private" variant="warning">{t('toothHistory.private')}</Badge>);
        return { line: d.title || d.file_name, details: t(`documents.categories.${d.category}`, { defaultValue: d.category }), badges };
      }
      default:
        return { line: '', badges: [] };
    }
  };

  /** Where an entry leads: its visit, plan, exam or document — as plain text when the user may not open it. */
  const sourceOf = (entry: Entry): ReactNode => {
    const { source } = entry;
    switch (source.type) {
      case 'encounter': {
        const text = t('toothHistory.link.visit', { number: source.number ?? '' });
        return can('encounters', 'read') ? (
          <Link to={`/encounters/${source.id}`} className={linkClass} onClick={onClose}>
            {text}
          </Link>
        ) : (
          <span className="text-sm text-text-secondary">{text}</span>
        );
      }
      case 'treatment_plan':
        return (
          <Link to={`/treatment-plans/${source.id}`} className={linkClass} onClick={onClose}>
            {t('toothHistory.link.plan', { number: source.number ?? '' })}
          </Link>
        );
      case 'perio_exam':
        return (
          <Link to={`/patients/${patientId}/perio/${source.id}`} className={linkClass} onClick={onClose}>
            {t('toothHistory.link.exam', { date: entry.kind === 'perio' ? dateOnly(entry.data.exam_date) : '' })}
          </Link>
        );
      case 'document':
        return (
          <Button variant="ghost" size="sm" className={`h-auto p-0 font-normal ${linkClass}`} onClick={() => onOpenDocument(source.id)}>
            {t('toothHistory.link.document')}
          </Button>
        );
      default:
        return null;
    }
  };

  const renderEntry = (entry: Entry, index: number) => {
    const Icon = ICONS[entry.kind];
    const { line, details, badges } = describe(entry);
    const other = entry.data.tooth_number !== toothNumber;
    return (
      <li key={`${entry.kind}:${entry.source.id}:${entry.occurred_at}:${index}`} data-kind={entry.kind} className="flex gap-ds-3 rounded-md border border-border bg-surface p-ds-3">
        <Icon className="mt-[2px] h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-ds-1">
          <p className="flex flex-wrap items-center gap-ds-2 text-[12px] font-semibold uppercase tracking-wide text-text-secondary">
            <span>{t(`toothHistory.kinds.${entry.kind}`)}</span>
            {other && <Badge variant="primary">{t('toothHistory.tooth_badge', { label: tooth(entry.data.tooth_number) })}</Badge>}
          </p>
          <p className="text-md font-medium text-text" dir="auto">
            {line}
          </p>
          {details && (
            <p className="text-sm text-text-secondary" dir="auto">
              {details}
            </p>
          )}
          {(badges.length > 0 || entry.source.type !== 'tooth') && (
            <div className="flex flex-wrap items-center gap-ds-2">
              {badges}
              {sourceOf(entry)}
            </div>
          )}
        </div>
      </li>
    );
  };

  const available = history?.kinds ?? [];

  return (
    <div className="space-y-ds-4">
      {counterpart != null && (
        <p className="text-sm text-text-secondary">
          {t(TEETH.get(counterpart)?.dentition === 'deciduous' ? 'toothHistory.with_primary' : 'toothHistory.with_permanent', { label: tooth(counterpart) })}
        </p>
      )}

      {available.length > 0 && (
        <div className="flex flex-wrap gap-ds-2" role="group" aria-label={t('toothHistory.filter')}>
          <Chip pressed={kinds.length === 0} onClick={() => setKinds([])}>
            {t('toothHistory.all')}
          </Chip>
          {available.map((kind) => (
            <Chip key={kind} pressed={kinds.includes(kind)} onClick={() => toggle(kind)}>
              {t(`toothHistory.kinds.${kind}`)}
            </Chip>
          ))}
        </div>
      )}

      {error !== null && <Alert variant="error">{error || t('errors.unexpected')}</Alert>}

      {loading ? (
        <div className="space-y-ds-3">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
          <Skeleton variant="block" />
        </div>
      ) : history && history.entries.length === 0 ? (
        <EmptyState icon={<HistoryIcon />} title={t('toothHistory.empty')} className="py-ds-6" />
      ) : history && shown.length === 0 ? (
        <EmptyState icon={<HistoryIcon />} title={t('toothHistory.empty_filtered')} className="py-ds-6" />
      ) : (
        groups.map((group) => (
          <section key={group.day} className="space-y-ds-2">
            <h3 className="text-sm font-semibold text-text">{group.label}</h3>
            <ul className="space-y-ds-2">{group.entries.map(renderEntry)}</ul>
          </section>
        ))
      )}
    </div>
  );
}

export default ToothHistoryDrawer;
