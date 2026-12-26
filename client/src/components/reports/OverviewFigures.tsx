import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/client';
import * as reportsApi from '../../api/reports';
import { Button, EmptyState } from '../ui';
import { formatNumber, formatPercent } from './format';

/**
 * 079 WP-13 T081-01/T081-02: the composed overview, and a figure's depth underneath it.
 *
 * Three rules this screen exists to keep, each of them a server decision it must not undo:
 *
 * - **An absent figure is absent.** The server omits a figure the caller may not see, so this renders the keys that are there and never defaults a
 *   missing one to zero: a zero would turn a permission into a number on the screen.
 * - **Branch on the code, never on the sentence.** A drill refuses with `figure_has_no_depth` (the report carries the figure as one total) or
 *   `figure_not_on_answer` (the report answered nothing for it). The wording is translated; the code is what decides.
 * - **A balance has no window.** `outstanding` is true as of now and arrives with `window: null`; it is labelled as of now, never with the period the
 *   other figures cover.
 */
const LABELS: Record<string, string> = {
  'totals.billed': 'billed',
  'totals.net_billed': 'net_billed',
  'totals.collected': 'collected',
  'totals.collection_ratio': 'collection_ratio',
  'totals.outstanding': 'outstanding',
  'totals.patients': 'patients_owing',
  insurers_owe: 'insurers_owe',
  total: 'appointments',
  no_show_rate: 'no_show_rate',
  cancellation_rate: 'cancellation_rate',
  seen: 'seen',
  new: 'new_patients',
  returning: 'returning',
  registrations: 'registrations',
};

/**
 * A figure in its own units: money as a 2-decimal string, a rate as a percentage, a count in the reader's digits.
 *
 * Only a **figure** may be a rate. The rows under it are counts and money - the statuses behind `no_show_rate` are 2 completed and 1 no-show, not 200%
 * - so a row is formatted from its own value: a string is money, a number is a count. Deciding the format from the figure's key drew a rate's rows as
 * percentages, which is a wrong number on the screen rather than a wrong label.
 */
const shownFigure = (key: string, value: unknown, currency: string, language: string): string => {
  if (typeof value === 'string') return `${value} ${currency}`;
  if (typeof value === 'number') {
    if (key.includes('rate') || key.includes('ratio')) return formatPercent(value, language);
    return formatNumber(value, language);
  }
  return String(value ?? '');
};

/** A row of a drill: its own value decides. Money arrives as a 2-decimal string, a count as a number, and no row is a rate. */
const shownRow = (value: unknown, currency: string, language: string): string => {
  if (typeof value === 'string') return `${value} ${currency}`;
  if (typeof value === 'number') return formatNumber(value, language);
  return String(value ?? '');
};

type Drill =
  | { key: string; answer: reportsApi.DrillAnswer }
  | { key: string; noDepth: true }
  | { key: string; failed: true };

export interface OverviewFiguresProps {
  /** Omitted on the dashboard: the server resolves the period it uses everywhere else (the month so far in the clinic's zone). */
  from?: string;
  to?: string;
  branchId?: string | null;
}

export function OverviewFigures({ from, to, branchId }: OverviewFiguresProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const [answer, setAnswer] = useState<reportsApi.OverviewAnswer | null>(null);
  // A failed load and an empty answer are two different facts, and "nothing to show" for a failure is a lie a reader cannot see through.
  const [failed, setFailed] = useState(false);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void reportsApi
      .overview({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(branchId ? { branch_id: branchId } : {}) })
      .then((loaded) => {
        if (!live) return;
        setAnswer(loaded);
        setFailed(false);
      })
      .catch(() => {
        if (!live) return;
        setAnswer(null);
        setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [from, to, branchId]);

  const open = useCallback(
    async (key: string) => {
      setBusy(key);
      try {
        const drilled = await reportsApi.overviewDrill({ figure: key, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(branchId ? { branch_id: branchId } : {}) });
        setDrill({ key, answer: drilled });
      } catch (error) {
        // The code decides, never the message: the sentence is translated and a screen that read it would break in Arabic.
        const code = error instanceof ApiError ? error.fieldErrorList.find((entry) => entry.code)?.code : undefined;
        if (code === 'figure_has_no_depth') setDrill({ key, noDepth: true });
        else if (code === 'figure_not_on_answer') setDrill(null);
        else setDrill({ key, failed: true });
      } finally {
        setBusy(null);
      }
    },
    [from, to, branchId]
  );

  if (failed) return <p className="text-sm text-danger">{t('reports.overview.load_failed')}</p>;
  if (!answer) return <EmptyState title={t('reports.overview.empty')} />;
  const entries = Object.entries(answer.figures);
  if (entries.length === 0) return <EmptyState title={t('reports.overview.empty')} />;

  return (
    <section className="flex flex-col gap-ds-4">
      <h2 className="text-lg font-semibold">{t('reports.overview.title')}</h2>
      <ul className="grid gap-ds-3 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map(([key, figure]) => (
          <li key={key}>
            <Button
              variant="ghost"
              className="flex w-full flex-col items-start gap-ds-1 p-ds-3 text-start"
              aria-label={t(`reports.overview.figures.${LABELS[key] ?? key}`)}
              isLoading={busy === key}
              onClick={() => void open(key)}
            >
              <span className="text-sm text-text-faint">{t(`reports.overview.figures.${LABELS[key] ?? key}`)}</span>
              <span className="text-2xl font-semibold" data-testid={`figure-${key}`}>
                {shownFigure(key, figure.value, answer.currency, language)}
              </span>
              <span className="text-xs text-text-faint">
                {/* A balance is true as of now; a period figure says which period, and the level says whose numbers these are. */}
                {figure.window ? t('reports.overview.over_period', { from: figure.window.from, to: figure.window.to }) : t('reports.overview.as_of_now')}
                {' - '}
                {figure.level === 'branch' ? t('reports.overview.branch_level') : t('reports.overview.clinic_level')}
              </span>
            </Button>
          </li>
        ))}
      </ul>

      {drill && 'noDepth' in drill && <p className="text-sm text-text-faint">{t('reports.overview.no_depth')}</p>}
      {drill && 'failed' in drill && <p className="text-sm text-danger">{t('reports.overview.drill_failed')}</p>}
      {drill && 'answer' in drill && (
        <div className="flex flex-col gap-ds-3 rounded-ds-md border border-border p-ds-3">
          <h3 className="text-base font-semibold">{t(`reports.overview.figures.${LABELS[drill.key] ?? drill.key}`)}</h3>
          {drill.answer.breakdown && (
            <div>
              <h4 className="text-sm text-text-faint">{t('reports.overview.breakdown')}</h4>
              <ul className="flex flex-col gap-ds-1">
                {drill.answer.breakdown.rows.map((row, index) => (
                  <li key={`${row.key}:${index}`} className="flex justify-between text-sm">
                    <span>{row.label ?? row.key}</span>
                    <span>{shownRow(row.value, drill.answer.currency, language)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {drill.answer.rows && (
            <div>
              <h4 className="text-sm text-text-faint">{t('reports.overview.rows')}</h4>
              <ul className="flex flex-col gap-ds-1">
                {drill.answer.rows.rows.map((row, index) => (
                  <li key={`${row.key}:${index}`} className="flex justify-between text-sm">
                    <span>{row.label ?? row.key}</span>
                    <span>{shownRow(row.value, drill.answer.currency, language)}</span>
                  </li>
                ))}
              </ul>
              {drill.answer.rows.truncated && <p className="text-xs text-text-faint">{t('reports.overview.truncated')}</p>}
            </div>
          )}
          {!drill.answer.breakdown && !drill.answer.rows && <p className="text-sm text-text-faint">{t('reports.overview.no_depth')}</p>}
        </div>
      )}
    </section>
  );
}

export default OverviewFigures;
