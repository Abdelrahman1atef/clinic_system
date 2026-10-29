import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FileText, Printer, Repeat } from 'lucide-react';
import { isApiError } from '../../api/client';
import type { SummaryPrescriptions } from '../../api/patients';
import { prescriptionsApi } from '../../api/prescriptions';
import { dateLocale } from '../../utils/date';
import { Badge, Button, Card, EmptyState, useToast } from '../ui';
import { OnCourseChip } from './OnCourseChip';
import { skippedText } from './labels';
import { printPrescription } from './print';

export interface RecentPrescriptionsCardProps {
  /** The summary key `prescriptions` (`null` = the patient has none). */
  summary: SummaryPrescriptions | null;
  /** Prescriptions Print — *Print* on an issued one. */
  canPrint: boolean;
  /** Prescriptions Write — *Repeat* into the open visit the summary names. */
  canWrite: boolean;
}

/**
 * 053 phase 1b (MVP v1.51 §28 RX19–RX20): the hub *Overview* card *Recent prescriptions* — the last three issued (or cancelled)
 * ones with their drugs, *Print* (the A5 PDF straight to the print dialog) and, when the reader has an open visit with the
 * patient, *Repeat*: a new draft there with the same drugs (checked again, diagnoses not copied), opened on its *Prescription*
 * section. The courses still running are the chip on top.
 */
export function RecentPrescriptionsCard({ summary, canPrint, canWrite }: RecentPrescriptionsCardProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const arabic = i18n.language.startsWith('ar');
  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(dateLocale(i18n.language)) : '');
  const openVisit = summary?.open_visit ?? null;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(null);
    }
  };

  const print = (id: string) =>
    run(`print-${id}`, async () => {
      const { letterhead, ...rx } = await prescriptionsApi.get(id);
      await printPrescription(rx, letterhead);
    });

  const repeat = (id: string) =>
    run(`repeat-${id}`, async () => {
      if (!openVisit) return;
      const draft = await prescriptionsApi.create(openVisit.id, { repeat_of: id });
      if (draft.skipped?.length) toast.show({ variant: 'warning', message: skippedText(draft.skipped, t) });
      navigate(`/encounters/${openVisit.id}?panel=prescription&from=overview`);
    });

  return (
    <Card title={t('prescriptions.recent.title')} data-testid="recent-prescriptions">
      {summary && summary.on_course.length > 0 && <OnCourseChip courses={summary.on_course} className="mb-ds-3" />}
      {!summary || summary.recent.length === 0 ? (
        <EmptyState icon={<FileText />} title={t('prescriptions.recent.empty')} className="py-ds-4" />
      ) : (
        <ul className="divide-y divide-border">
          {summary.recent.map((rx) => (
            <li key={rx.id} className="flex flex-wrap items-center gap-x-ds-3 gap-y-ds-1 py-ds-2">
              <span className="font-semibold text-text tabular-nums" dir="ltr">{rx.number}</span>
              <Badge variant={rx.status === 'issued' ? 'success' : 'danger'}>{t(`prescriptions.statuses.${rx.status}`)}</Badge>
              <span className="text-sm text-text-secondary">
                {day(rx.issued_at)} · {(arabic && rx.prescriber.name_ar) || rx.prescriber.name}
              </span>
              <span className="w-full text-sm text-text" dir="ltr">
                {rx.items.map((item) => [item.generic_name, item.strength].filter(Boolean).join(' ')).join(' · ')}
              </span>
              <div className="flex flex-wrap gap-ds-2">
                {canPrint && rx.status === 'issued' && (
                  <Button size="sm" variant="secondary" isLoading={busy === `print-${rx.id}`} disabled={!!busy} onClick={() => void print(rx.id)}>
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    {t('prescriptions.panel.print')}
                  </Button>
                )}
                {canWrite && openVisit && (
                  <Button
                    size="sm"
                    variant="ghost"
                    isLoading={busy === `repeat-${rx.id}`}
                    disabled={!!busy}
                    aria-label={t('prescriptions.recent.repeat_in', { number: rx.number ?? '', visit: openVisit.encounter_number })}
                    onClick={() => void repeat(rx.id)}
                  >
                    <Repeat className="h-4 w-4" aria-hidden="true" />
                    {t('prescriptions.recent.repeat')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default RecentPrescriptionsCard;
