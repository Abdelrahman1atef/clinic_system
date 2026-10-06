import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { DentalProcedureKind, Tooth } from '../../api/dental';
import { Card, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import { readingOrderOf, toothLabelOf, type LabelMode } from './teeth';
import { workOf } from './work';

/** One tooth with open planned work: its state now and once the open plans are done (display only — rule 22). */
export interface PlannedChange {
  tooth: Tooth;
  now: { status: Tooth['status']; work: DentalProcedureKind[] };
  after: { status: Tooth['status']; work: DentalProcedureKind[]; named: string[] };
  plans: string[];
}

/**
 * 021 US8 (FR-056, MVP v1.16 §10 rule 22): per tooth with open planned procedures, in the chart's reading order — the
 * status and existing work now, and after the plans: a planned extraction leaves the tooth missing without its work, a
 * planned implant makes it an implant, other planned kinds join the work; planned items without a kind are named.
 */
const plannedChangesOf = (teeth: readonly Tooth[]): PlannedChange[] =>
  readingOrderOf(teeth.filter((tooth) => (tooth.planned?.length ?? 0) > 0)).map((tooth) => {
    const items = tooth.planned ?? [];
    const kinds = [...new Set(items.flatMap((item) => (item.dental_kind ? [item.dental_kind] : [])))];
    const existing = workOf(tooth).kinds;
    const extraction = kinds.includes('extraction');
    const status: Tooth['status'] = kinds.includes('implant') ? 'implant' : extraction ? 'missing' : tooth.status;
    const added = kinds.filter((kind) => kind !== 'extraction' && !(kind === 'implant' && status === 'implant'));
    return {
      tooth,
      now: { status: tooth.status, work: existing },
      after: {
        status,
        work: [...new Set([...(extraction ? [] : existing), ...added])],
        named: [...new Set(items.filter((item) => !item.dental_kind).map((item) => item.name))],
      },
      plans: [...new Set(items.map((item) => item.plan_number))],
    };
  });

const stateText = (status: Tooth['status'], work: readonly DentalProcedureKind[], named: readonly string[], t: TFunction) => {
  const parts = [...work.map((kind) => t(`dental.procedure_kind.${kind}`)), ...named];
  const statusText = t(`dental.tooth_status.${status}`);
  return parts.length ? `${statusText} · ${parts.join(t('dental.plannedChanges.list_separator'))}` : statusText;
};

/** The *Planned changes* card under the chart — nothing when no tooth has planned work. */
export function PlannedChanges({ teeth, labelMode }: { teeth: readonly Tooth[]; labelMode: LabelMode }) {
  const { t } = useTranslation();
  const rows = plannedChangesOf(teeth);
  if (rows.length === 0) return null;
  return (
    <Card title={t('dental.plannedChanges.title')}>
      <p className="mb-ds-3 text-sm text-text-secondary">{t('dental.plannedChanges.hint')}</p>
      <Table>
        <TableHead>
          <TableRow>
            <TableHeaderCell>{t('dental.plannedChanges.tooth')}</TableHeaderCell>
            <TableHeaderCell>{t('dental.plannedChanges.now')}</TableHeaderCell>
            <TableHeaderCell>{t('dental.plannedChanges.after')}</TableHeaderCell>
            <TableHeaderCell>{t('dental.plannedChanges.plans')}</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map(({ tooth, now, after, plans }) => (
            <TableRow key={tooth.id} data-tooth={tooth.tooth_number}>
              <TableCell className="font-semibold">{toothLabelOf(tooth.tooth_number, labelMode)}</TableCell>
              <TableCell>{stateText(now.status, now.work, [], t)}</TableCell>
              <TableCell>{stateText(after.status, after.work, after.named, t)}</TableCell>
              <TableCell>
                <span dir="ltr">{plans.join(', ')}</span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

export default PlannedChanges;
