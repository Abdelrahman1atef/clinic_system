import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Range } from '../../api/reports';
import { StatCard, StatsGrid } from '../ui';
import { formatDelta } from './format';
import { periodLabel } from './periods';

export interface ReportTotalItem {
  key: string;
  label: string;
  /** The figure as shown (money, a count, a percentage). */
  value: string;
  /**
   * The figure and its value in the comparison period, as numbers, for the change hint. Leave `current` out for a
   * figure that is never compared; a `null` / missing `previous` reads *— No comparison*.
   */
  current?: number | null;
  previous?: number | null;
  /** A rate: its change is told in percentage points. */
  points?: boolean;
  /** A second line after the change (e.g. *Billed 21 000 · Credit notes 500*). */
  hint?: string;
  icon?: ReactNode;
  /** Where the figure leads (e.g. *Insurers owe* → the receivables page): the card becomes a link (D15). */
  to?: string;
}

/** A linked card: the whole card is the link, with a visible focus ring. */
const LINKED_CARD = 'block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export interface ReportTotalsProps {
  items: ReportTotalItem[];
  /** The comparison period (`ReportMeta.comparison`), named in each change hint. */
  comparison: Range | null;
  className?: string;
}

/**
 * 025 contracts/ui.md (*ReportTotals*, FR-010, D8): a tab's headline figures as `StatCard`s, each with its change
 * against the comparison period — *▲ Up 12% vs 1–8 Sept 2026*, *▼ Down …*, *No change …* or *— No comparison*. The
 * direction is told by the arrow and the words, never by colour alone; rates change in percentage points.
 */
export function ReportTotals({ items, comparison, className }: ReportTotalsProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const period = comparison ? periodLabel(comparison.from, comparison.to, language) : '';

  const deltaText = (item: ReportTotalItem): string | null => {
    if (item.current === undefined) return null;
    const delta = comparison ? formatDelta(item.current, item.previous, language, { points: item.points }) : null;
    if (!delta) return t('reports.delta.none');
    if (delta.direction === 'flat') return t('reports.delta.flat', { period });
    if (delta.amount === null) return t(delta.direction === 'up' ? 'reports.delta.up_from_zero' : 'reports.delta.down_from_zero', { period });
    const amount = delta.unit === 'points' ? t('reports.delta.points', { value: delta.amount }) : delta.amount;
    return t(delta.direction === 'up' ? 'reports.delta.up' : 'reports.delta.down', { amount, period });
  };

  return (
    <StatsGrid className={className}>
      {items.map((item) => {
        const hint = [deltaText(item), item.hint].filter(Boolean).join(' · ');
        if (!item.to) return <StatCard key={item.key} label={item.label} value={item.value} icon={item.icon} hint={hint || undefined} />;
        return (
          <Link key={item.key} to={item.to} className={LINKED_CARD}>
            <StatCard label={item.label} value={item.value} icon={item.icon} hint={hint || undefined} />
          </Link>
        );
      })}
    </StatsGrid>
  );
}

export default ReportTotals;
