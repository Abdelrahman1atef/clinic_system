import { Suspense, lazy } from 'react';
import { Skeleton } from '../ui';
import { usePreference } from '../../preferences/store';
import type { ChartStyle, ChartViewProps } from './chartView';
import Odontogram from './Odontogram';

// The Advanced renderer and its artwork load only when the user's style asks for them (016 FR-027).
const AnatomicalChart = lazy(() => import('./anatomical/AnatomicalChart'));

/** The chart in the user's style (`chart_style` preference), or the `style` given — the switch between the two renderers. */
export function ToothChart({ style, ...props }: ChartViewProps & { style?: ChartStyle }) {
  const preferred = usePreference('chart_style');
  const current = style ?? preferred;
  if (current === 'advanced') {
    return (
      <Suspense fallback={<Skeleton variant="block" className="h-64" />}>
        <AnatomicalChart {...props} />
      </Suspense>
    );
  }
  return <Odontogram {...props} />;
}

export default ToothChart;
