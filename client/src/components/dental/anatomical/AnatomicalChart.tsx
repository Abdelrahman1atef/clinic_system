import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { toothLabel } from '../teeth';
import { DEFAULT_CHART_LAYERS, type ChartViewProps } from '../chartView';
import { ChartLegend } from '../ChartLegend';
import { detailMarksOf, orthoMarksOf } from '../geometry';
import { bridgeConnectors, coveringWorkOf, plannedBridgeConnectors, workLegendOf } from '../work';
import { canalHalf, canalHalfIdFor, hatchIdFor } from './glyphs';
import { COL_W, PAD_X, layoutChart, type PlacedTooth } from './layout';
import { SideTooth, clipIdFor } from './SideTooth';
import { SIDE_TEMPLATES, type SideArt, type SideTemplateKey } from './toothSideShapes';

const round = (n: number) => Math.round(n * 10) / 10;

/** The outline, crown region (y ≥ neck line) and root region (y ≤ neck line) clip paths of one drawing; 021 US6: and the
 * crown-side half of its canal (the canal layers are the template's permanent ones). */
function TemplateClips({ uid, template, primary, art }: { uid: string; template: SideTemplateKey; primary: boolean; art: SideArt }) {
  const id = (region: 'out' | 'crown' | 'root') => clipIdFor(uid, template, primary, region);
  const margin = 20;
  const half = canalHalf(SIDE_TEMPLATES[template].permanent);
  return (
    <>
      <clipPath id={id('out')}>
        <path d={art.outline} />
      </clipPath>
      <clipPath id={id('crown')}>
        <rect x={-margin} y={art.cejY} width={art.width + margin * 2} height={art.height - art.cejY + margin} />
      </clipPath>
      <clipPath id={id('root')}>
        <rect x={-margin} y={-margin} width={art.width + margin * 2} height={art.cejY + margin} />
      </clipPath>
      {half && (
        <clipPath id={canalHalfIdFor(uid, template, primary)}>
          <rect x={half.x} y={half.y} width={half.width} height={half.height} />
        </clipPath>
      )}
    </>
  );
}

/**
 * The Advanced chart style (016, MVP §10 *Chart Styles*): every tooth as a buccal side view with roots plus a
 * five-surface top view, on one 16-column grid where deciduous teeth sit under their permanent successors.
 * Implements the same `ChartViewProps` as the Basic arch; always `dir="ltr"`, patient's right on the viewer's left.
 */
export function AnatomicalChart({
  teeth, selectedToothIds, onSelect, labelMode, view = 'existing', showPlanned = false, markedTeeth, compact = false, layers = DEFAULT_CHART_LAYERS, onClear,
}: ChartViewProps) {
  const { t } = useTranslation();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const layout = useMemo(() => layoutChart(teeth), [teeth]);
  const selectedIds = new Set(selectedToothIds);
  const showExisting = view !== 'planned';
  const drawPlanned = showPlanned && view !== 'existing';
  // 021 US7 (rule 22): the orthodontic markers are a display layer the user can hide.
  const showOrtho = layers.includes('ortho');
  // 021 US8 (FR-057): healthy pulp and the bone & gum line — the Advanced style's anatomy layers.
  const showPulp = layers.includes('pulp');
  const showBone = layers.includes('bone');

  // One set of clip paths per drawing in use — not per tooth (research R13).
  const clips = useMemo(() => {
    const seen = new Map<string, { template: SideTemplateKey; primary: boolean; art: SideArt }>();
    for (const p of layout.placed) {
      const templ = SIDE_TEMPLATES[p.template];
      const primary = p.band.endsWith('deciduous') && Boolean(templ.primary);
      const key = `${p.template}-${primary}`;
      if (!seen.has(key)) seen.set(key, { template: p.template, primary, art: primary && templ.primary ? templ.primary : templ.permanent });
    }
    return [...seen.entries()];
  }, [layout]);

  // 021 US6: spanning work (dentures, bars) is drawn on every tooth it covers; the legend names the work and materials drawn.
  const covering = useMemo(() => coveringWorkOf(teeth), [teeth]);
  const legend = useMemo(() => workLegendOf(teeth), [teeth]);

  const placedById = new Map(layout.placed.map((p) => [p.tooth.id, p] as const));
  const centreOf = (p: PlacedTooth) => ({ x: p.x, y: p.upper ? p.occlusalY - 16 : p.occlusalY + 16 });
  const segment = (a: PlacedTooth | undefined, b: PlacedTooth | undefined, key: string) => {
    if (!a || !b) return null;
    const from = centreOf(a);
    const to = centreOf(b);
    return { key, x1: round(from.x + (to.x - from.x) * 0.3), x2: round(from.x + (to.x - from.x) * 0.7), y: round((from.y + to.y) / 2) };
  };
  const connectors = showExisting
    ? bridgeConnectors(layout.placed.map((p) => p.tooth)).flatMap(([a, b]) => {
        const seg = segment(placedById.get(a.id), placedById.get(b.id), `${a.fdi}-${b.fdi}`);
        return seg ? [seg] : [];
      })
    : [];
  const plannedConnectors = drawPlanned
    ? plannedBridgeConnectors(layout.placed.map((p) => p.tooth)).flatMap(([a, b]) => {
        const seg = segment(placedById.get(a.id), placedById.get(b.id), `planned-${a.fdi}-${b.fdi}`);
        return seg ? [seg] : [];
      })
    : [];

  const midlineX = PAD_X + (8 - layout.columns[0]) * COL_W;
  const both = layout.bands.some((b) => b.startsWith('upper')) && layout.bands.some((b) => b.startsWith('lower'));

  return (
    <div dir="ltr" className="flex w-full flex-col items-center gap-ds-3" data-testid="anatomical-chart">
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="mx-auto h-auto w-full min-w-[640px] max-w-4xl select-none"
          role="group"
          aria-label={t('dental.section_title')}
        >
          <defs>
            {clips.map(([key, { template, primary, art }]) => (
              <TemplateClips key={key} uid={uid} template={template} primary={primary} art={art} />
            ))}
            {/* 021 US6 (FR-044): a medicated dressing is drawn hatched. */}
            <pattern id={hatchIdFor(uid)} width={3} height={3} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1={0} y1={0} x2={0} y2={3} className="stroke-accent" strokeWidth={1.4} />
            </pattern>
          </defs>

          <line x1={midlineX} y1={0} x2={midlineX} y2={layout.height} className="stroke-border" strokeWidth={1} strokeDasharray="3 4" />
          {both && <line x1={PAD_X} y1={layout.midlineY} x2={layout.width - PAD_X} y2={layout.midlineY} className="stroke-border" strokeWidth={1} />}
          {!compact && (
            <>
              <text x={PAD_X + 2} y={layout.midlineY - 4} fontSize={11} className="fill-text-faint">
                {t('dental.patient_right')}
              </text>
              <text x={layout.width - PAD_X - 2} y={layout.midlineY - 4} textAnchor="end" fontSize={11} className="fill-text-faint">
                {t('dental.patient_left')}
              </text>
            </>
          )}

          {layout.placed.map((p) => (
            <SideTooth
              key={p.tooth.id}
              placed={p}
              uid={uid}
              label={toothLabel(p.tooth, labelMode)}
              selected={selectedIds.has(p.tooth.id)}
              onSelect={onSelect}
              showExisting={showExisting}
              showPlanned={drawPlanned}
              docCount={markedTeeth?.get(p.tooth.tooth_number) ?? 0}
              covering={covering.get(p.tooth.tooth_number)}
              showOrtho={showOrtho}
              showPulp={showPulp}
              showBone={showBone}
              onClear={onClear}
            />
          ))}

          {connectors.map(({ key, x1, x2, y }) => (
            <line key={key} data-connector={key} x1={x1} y1={y} x2={x2} y2={y} className="pointer-events-none stroke-accent" strokeWidth={5} strokeLinecap="round" />
          ))}
          {plannedConnectors.map(({ key, x1, x2, y }) => (
            <line
              key={key}
              data-planned-connector={key}
              x1={x1}
              y1={y}
              x2={x2}
              y2={y}
              className="pointer-events-none stroke-primary"
              strokeWidth={4}
              strokeLinecap="round"
              strokeDasharray="4 3"
            />
          ))}
        </svg>
      </div>
      {!compact && (
        <ChartLegend
          style="advanced"
          showPlanned={showPlanned}
          showDocs={layout.placed.some((p) => (markedTeeth?.get(p.tooth.tooth_number) ?? 0) > 0)}
          details={detailMarksOf(layout.placed.map((p) => p.tooth))}
          work={legend.marks}
          materials={legend.materials}
          ortho={showOrtho ? orthoMarksOf(layout.placed.map((p) => p.tooth)) : undefined}
          anatomy={[...(showPulp ? (['pulp'] as const) : []), ...(showBone ? (['bone', 'gum'] as const) : [])]}
        />
      )}
    </div>
  );
}

export default AnatomicalChart;
