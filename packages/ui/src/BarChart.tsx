import { useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from './cn';
import { niceMax } from './chartScale';

export type BarChartToken = 'chart-1' | 'chart-2' | 'chart-3';

export interface BarChartDatum {
  key: string;
  /** The category (a period, a bucket, a source) — shown under the bars, truncated with the full text as a title. */
  label: string;
  /** One value per series, in the order of `series`. */
  values: number[];
}

export interface BarChartSeries {
  name: string;
  token: BarChartToken;
}

export interface BarChartProps {
  data: BarChartDatum[];
  /** At most three series, coloured in fixed order (`chart-1`, `chart-2`, `chart-3`). */
  series: BarChartSeries[];
  /** Formats a value for the axis and the tooltip (money, counts, percentages). */
  format: (value: number) => string;
  orientation?: 'vertical' | 'horizontal';
  /** A summary of what the chart shows (its accessible name); the table beside it carries the figures. */
  ariaLabel: string;
  /** Shown instead of the chart when there is nothing to draw (default *No data for this period*). */
  emptyLabel?: string;
  className?: string;
}

/** Static class names per token, so the styles are generated (Tailwind reads whole class names). */
const FILL: Record<BarChartToken, string> = { 'chart-1': 'bg-chart-1', 'chart-2': 'bg-chart-2', 'chart-3': 'bg-chart-3' };

/** Category labels shown under vertical bars at most — the others stay blank so the shown ones are read whole. */
const MAX_LABELS = 8;

const percent = (value: number, max: number) => `${Math.round((Math.max(value, 0) / max) * 10_000) / 100}%`;

/**
 * 025 research R15 (FR-039): a bar chart drawn with HTML — no charting library. Vertical bars are flex columns, one
 * group per category with one bar per series (2 px apart, rounded at the data end), heights as percentages of one value
 * axis (0, half, maximum). The categories follow the document's direction, so Arabic reads from the right without extra
 * code. Two or more series get a legend (a single series is named by its title); hovering or focusing a group shows
 * every series value (`role="tooltip"`). The chart is an image with a summary for assistive technology — the table of
 * the same figures sits next to it and is the accessible form. Values below zero draw no bar (the table shows them).
 * Owner 2026-10-23: the chart follows the page's theme (it was a light island); the chart colours read on both.
 */
export const BarChart = ({ data, series, format, orientation = 'vertical', ariaLabel, emptyLabel, className }: BarChartProps) => {
  const { t } = useTranslation();
  const tooltipId = useId();
  const [active, setActive] = useState<number | null>(null);

  const largest = Math.max(0, ...data.flatMap((d) => d.values.slice(0, series.length)));
  if (data.length === 0 || largest <= 0) {
    return (
      <div className={cn('flex min-h-24 items-center justify-center rounded-md border border-dashed border-border px-ds-4 py-ds-5 text-sm text-text-faint', className)}>
        {emptyLabel ?? t('ui.bar_chart.empty')}
      </div>
    );
  }

  const max = niceMax(largest);
  const ticks = [0, max / 2, max];
  const labelStep = Math.max(1, Math.ceil(data.length / MAX_LABELS));

  const legend = series.length >= 2 && (
    <ul className="flex flex-wrap gap-ds-4" data-testid="bar-chart-legend">
      {series.map((s) => (
        <li key={s.name} className="flex items-center gap-ds-1 text-sm text-text-secondary">
          <span aria-hidden="true" className={cn('inline-block h-2.5 w-2.5 rounded-full', FILL[s.token])} />
          {s.name}
        </li>
      ))}
    </ul>
  );

  const groupProps = (index: number, datum: BarChartDatum) => ({
    'data-testid': 'bar-chart-group',
    'data-key': datum.key,
    tabIndex: 0,
    'aria-label': `${datum.label}: ${series.map((s, i) => `${s.name} ${format(datum.values[i] ?? 0)}`).join(', ')}`,
    'aria-describedby': active === index ? tooltipId : undefined,
    onMouseEnter: () => setActive(index),
    onMouseLeave: () => setActive((current) => (current === index ? null : current)),
    onFocus: () => setActive(index),
    onBlur: () => setActive((current) => (current === index ? null : current)),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActive(null);
    },
  });

  const tooltip = (index: number, datum: BarChartDatum, alignEnd: boolean) =>
    active === index && (
      <div
        role="tooltip"
        id={tooltipId}
        className={cn(
          'pointer-events-none absolute z-10 min-w-36 rounded-sm border border-border bg-surface px-ds-3 py-ds-2 text-sm text-text shadow-md',
          orientation === 'vertical' ? 'bottom-full mb-ds-1' : 'top-full mt-ds-1',
          alignEnd ? 'end-0' : 'start-0'
        )}
      >
        <div className="mb-ds-1 font-medium text-text">{datum.label}</div>
        {series.map((s, i) => (
          <div key={s.name} className="flex items-center justify-between gap-ds-3 whitespace-nowrap">
            <span className="flex items-center gap-ds-1 text-text-secondary">
              <span aria-hidden="true" className={cn('inline-block h-2 w-2 rounded-full', FILL[s.token])} />
              {s.name}
            </span>
            <span className="tabular-nums text-text" dir="ltr">
              {format(datum.values[i] ?? 0)}
            </span>
          </div>
        ))}
      </div>
    );

  if (orientation === 'horizontal') {
    return (
      <figure className={cn('m-0 flex flex-col gap-ds-3 p-ds-2', className)}>
        {legend}
        <div role="img" aria-label={ariaLabel} className="flex flex-col gap-ds-2">
          {data.map((datum, index) => (
            <div key={datum.key} className="flex items-center gap-ds-3">
              <span className="w-32 shrink-0 truncate text-sm text-text-secondary" title={datum.label}>
                {datum.label}
              </span>
              <div
                {...groupProps(index, datum)}
                className="relative flex min-w-0 flex-1 flex-col gap-0.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {series.map((s, i) => (
                  <div
                    key={s.name}
                    data-bar=""
                    data-series={i}
                    className={cn('h-3 rounded-e-bar', FILL[s.token])}
                    style={{ width: percent(datum.values[i] ?? 0, max), minWidth: (datum.values[i] ?? 0) > 0 ? 2 : 0 }}
                  />
                ))}
                {tooltip(index, datum, false)}
              </div>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-ds-3" aria-hidden="true">
          <span className="w-32 shrink-0" />
          <div className="flex flex-1 justify-between text-sm text-text-faint tabular-nums" data-testid="bar-chart-axis">
            {ticks.map((tick) => (
              <span key={tick} dir="ltr" data-tick="">
                {format(tick)}
              </span>
            ))}
          </div>
        </div>
      </figure>
    );
  }

  return (
    <figure className={cn('m-0 flex flex-col gap-ds-3 p-ds-2', className)}>
      {legend}
      <div className="flex gap-ds-2">
        <div className="relative h-48 shrink-0 text-sm text-text-faint tabular-nums" aria-hidden="true" data-testid="bar-chart-axis">
          {/* The widest label keeps the column's width; the three labels sit at their heights. */}
          <span className="invisible block" dir="ltr">
            {format(max)}
          </span>
          {ticks.map((tick) => (
            <span
              key={tick}
              dir="ltr"
              data-tick=""
              className="absolute end-0 -translate-y-1/2 whitespace-nowrap"
              style={{ top: `${100 - (tick / max) * 100}%` }}
            >
              {format(tick)}
            </span>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-ds-1">
          <div role="img" aria-label={ariaLabel} className="relative h-48 border-b border-border">
            {ticks.slice(1).map((tick) => (
              <div key={tick} aria-hidden="true" className="absolute inset-x-0 border-t border-border" style={{ top: `${100 - (tick / max) * 100}%` }} />
            ))}
            <div className="relative flex h-full items-end gap-ds-1">
              {data.map((datum, index) => (
                <div
                  key={datum.key}
                  {...groupProps(index, datum)}
                  className="relative flex h-full min-w-0 flex-1 items-end justify-center gap-0.5 rounded-sm px-px outline-none hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {series.map((s, i) => (
                    <div
                      key={s.name}
                      data-bar=""
                      data-series={i}
                      className={cn('w-full max-w-6 rounded-t-bar', FILL[s.token])}
                      style={{ height: percent(datum.values[i] ?? 0, max), minHeight: (datum.values[i] ?? 0) > 0 ? 2 : 0 }}
                    />
                  ))}
                  {tooltip(index, datum, index >= data.length / 2)}
                </div>
              ))}
            </div>
          </div>
          {/* Owner 2026-10-23: with many categories (a month by day) every label was cut to a sliver — at most eight are
              shown, whole, centred under their bar and free to run over their empty neighbours; the tooltip names every bar. */}
          <div className="flex gap-ds-1" aria-hidden="true">
            {data.map((datum, index) => (
              <span key={datum.key} className="flex min-w-0 flex-1 justify-center text-sm text-text-faint" title={datum.label}>
                {index % labelStep === 0 && <span className="whitespace-nowrap">{datum.label}</span>}
              </span>
            ))}
          </div>
        </div>
      </div>
    </figure>
  );
};
