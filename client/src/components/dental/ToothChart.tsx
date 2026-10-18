import { Suspense, lazy } from 'react';
import { LIGHT_ISLAND, Skeleton, lightIslandClassName } from '../ui';
import { usePreference } from '../../preferences/store';
import type { ChartStyle, ChartViewProps } from './chartView';
import Odontogram from './Odontogram';

// The Advanced renderer and its artwork load only when the user's style asks for them (016 FR-027).
const AnatomicalChart = lazy(() => import('./anatomical/AnatomicalChart'));

/** The chart in the user's style (`chart_style` preference), or the `style` given — the switch between the two renderers.
 * 021 US7: the display layers follow the user too (`chart_layers`), unless given. */
export function ToothChart({ style, layers, ...rest }: ChartViewProps & { style?: ChartStyle }) {
  const preferred = usePreference('chart_style');
  const preferredLayers = usePreference('chart_layers');
  const props = { ...rest, layers: layers ?? preferredLayers };
  const current = style ?? preferred;
  // 030 (MVP v1.25 §3 T4): a light island — material, condition and anatomy colours never change with the theme.
  return (
    <div {...LIGHT_ISLAND} className={lightIslandClassName} data-testid="tooth-chart-island">
      {current === 'advanced' ? (
        <Suspense fallback={<Skeleton variant="block" className="h-64" />}>
          <AnatomicalChart {...props} />
        </Suspense>
      ) : (
        <Odontogram {...props} />
      )}
    </div>
  );
}

export default ToothChart;
