import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tooth, ToothConditionType } from '../../../api/dental';
import { cn } from '../../ui';
import type { ChartSelectExtra } from '../chartView';
import { toothAria, toothTooltip } from '../chartText';
import { DEPTH_FILL, depthForSurface, secondaryRings, severityForSurface, toothSeverity, underCrownSeverity, type Severity } from '../geometry';
import type { ToothSurface } from '../teeth';
import { useToothActivation } from '../useToothActivation';
import { plannedWorkOf, workOf } from '../work';
import { burstPoints, crownMarginBand, lesionEllipse } from './glyphs';
import { COL_W, SIGNS, quadrantTransformFor, type PlacedTooth } from './layout';
import { PRIMARY_FALLBACK_SCALE, SIDE_TEMPLATES, type SideArt } from './toothSideShapes';
import { CROSS_SIZE, crossZones, sideZones } from './zones';

const NO_WORK = workOf({ status: 'present', procedures: [] });
const NO_PLANNED = plannedWorkOf({ status: 'present', planned: [] });

/** Ids of the per-template clip paths that `AnatomicalChart` puts in `<defs>` (one set per drawing, not per tooth). */
export type ClipRegion = 'out' | 'crown' | 'root';
export const clipIdFor = (uid: string, template: string, primary: boolean, region: ClipRegion) => `${uid}-${template}-${primary ? 'm' : 'p'}-${region}`;

/** Hidden-surface conditions that draw a glyph on the root end, and where. */
const GLYPH_OF: Partial<Record<ToothConditionType, 'pulp' | 'apex' | 'neck' | 'root' | 'radix'>> = {
  pulpitis: 'pulp',
  pulp_necrosis: 'pulp',
  periapical_lesion: 'apex',
  abscess: 'apex',
  root_caries: 'neck',
  calculus: 'neck',
  resorption: 'root',
  retained_root: 'radix',
};

const zoneCache = new WeakMap<SideArt, Record<'front' | 'back', Partial<Record<ToothSurface, string>>>>();
const sideZonesOf = (art: SideArt, front: boolean) => {
  let entry = zoneCache.get(art);
  if (!entry) {
    entry = { front: sideZones(art, true), back: sideZones(art, false) };
    zoneCache.set(art, entry);
  }
  return front ? entry.front : entry.back;
};
const CROSS_FRONT = crossZones(true);
const CROSS_BACK = crossZones(false);

const severityClass = (severity: Severity) => (severity === 'active' ? 'fill-danger' : 'fill-warning');
const severityStroke = (severity: Severity) => (severity === 'active' ? 'stroke-danger' : 'stroke-warning');
const worst = (list: readonly { status: string }[]): Severity => (list.some((c) => c.status === 'active') ? 'active' : 'monitoring');
const PLANNED_SHAPE = 'fill-primary-light stroke-primary';

/** 021 US5: the outer square of the top view — the ring of a whole-tooth secondary caries. */
const CROSS_HALF = CROSS_SIZE / 2;
const CROSS_OUTLINE = `${-CROSS_HALF},${-CROSS_HALF} ${CROSS_HALF},${-CROSS_HALF} ${CROSS_HALF},${CROSS_HALF} ${-CROSS_HALF},${CROSS_HALF}`;

const lesionCache = new WeakMap<readonly string[], ReturnType<typeof lesionEllipse>>();
const lesionOf = (paths: readonly string[]) => {
  let ellipse = lesionCache.get(paths);
  if (!ellipse) {
    ellipse = lesionEllipse(paths);
    lesionCache.set(paths, ellipse);
  }
  return ellipse;
};

/** MVP v1.16: a periapical lesion's type at the apex — a granuloma round and filled, a cyst outlined, an abscess a filled burst. */
function LesionShape({ type, paths, severity }: { type: 'granuloma' | 'cyst' | 'abscess'; paths: readonly string[]; severity: Severity }) {
  const e = lesionOf(paths);
  if (type === 'abscess') return <polygon points={burstPoints(e)} className={severityClass(severity)} opacity={0.85} strokeLinejoin="round" />;
  if (type === 'cyst') return <ellipse cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} className={cn('fill-none', severityStroke(severity))} strokeWidth={1.8} />;
  return <ellipse cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} className={severityClass(severity)} opacity={0.6} />;
}

const DocsGlyph = ({ x, y }: { x: number; y: number }) => (
  <g data-marker="docs" className="pointer-events-none">
    <rect x={x - 4} y={y - 5} width={8} height={10} rx={1.5} className="fill-surface stroke-info" strokeWidth={1.5} />
    <line x1={x - 2} y1={y - 1} x2={x + 2} y2={y - 1} className="stroke-info" strokeWidth={1} strokeLinecap="round" />
    <line x1={x - 2} y1={y + 2} x2={x + 2} y2={y + 2} className="stroke-info" strokeWidth={1} strokeLinecap="round" />
  </g>
);

interface SideToothProps {
  placed: PlacedTooth;
  uid: string;
  label: string;
  selected: boolean;
  onSelect: (tooth: Tooth, additive: boolean, extra?: ChartSelectExtra) => void;
  showExisting: boolean;
  showPlanned: boolean;
  docCount: number;
}

/** One tooth of the Advanced chart: the buccal side view with roots, the five-surface top view and the label. */
function SideToothBase({ placed, uid, label, selected, onSelect, showExisting, showPlanned, docCount }: SideToothProps) {
  const { t } = useTranslation();
  const { tooth, template, quadrant, x, occlusalY, crossY, labelY, rootEndY, upper } = placed;
  const templ = SIDE_TEMPLATES[template];
  const deciduous = placed.band.endsWith('deciduous');
  const art = deciduous && templ.primary ? templ.primary : templ.permanent;
  const layers = templ.permanent;
  const scaled = deciduous && !templ.primary;
  const usesPrimary = deciduous && Boolean(templ.primary);
  const front = tooth.valid_surfaces.includes('I');
  const clip = (region: ClipRegion) => `url(#${clipIdFor(uid, template, usesPrimary, region)})`;

  const work = showExisting ? workOf(tooth) : NO_WORK;
  const planned = showPlanned ? plannedWorkOf(tooth) : NO_PLANNED;
  const status = tooth.status;
  const missing = status === 'missing' && !work.pontic;
  const shifted = status === 'impacted' || status === 'unerupted';
  const implantDrawn = status === 'implant' || work.implant;
  const hasCap = work.kinds.includes('crown') || work.kinds.includes('bridge_abutment');
  const open = status === 'missing' ? [] : tooth.conditions.filter((c) => c.status !== 'treated');
  const of = (glyph: 'pulp' | 'apex' | 'neck' | 'root' | 'radix') => open.filter((c) => GLYPH_OF[c.condition] === glyph);
  const severity = toothSeverity(tooth.conditions);
  // Conditions with their own root-level drawing (glyphs) do not also tint the whole crown.
  const surfaceConditions = tooth.conditions.filter((c) => !GLYPH_OF[c.condition]);

  const tooltip = toothTooltip({ tooth, label, work, planned, docCount }, t);
  const activation = useToothActivation((additive, extra) => (extra ? onSelect(tooth, additive, extra) : onSelect(tooth, additive)));

  const { sx, sy } = SIGNS[quadrant];
  const k = scaled ? PRIMARY_FALLBACK_SCALE : 1;
  // Mesial always faces the midline: a template drawn the other way round is mirrored once more.
  const place = `translate(${x} ${occlusalY}) scale(${sx * art.mesialSign * k} ${sy * k}) translate(${-art.width / 2} ${-art.tipY})`;
  const crownHeight = art.tipY - art.cejY;
  const shift = shifted ? `translate(0 ${-Math.round(crownHeight * 0.35 * 10) / 10})` : undefined;
  const crownCentre = { x: art.width / 2, y: (art.cejY + art.tipY) / 2 };

  const zones = sideZonesOf(art, front);
  const crossBase = front ? CROSS_FRONT : CROSS_BACK;
  const coloured = status === 'missing' ? [] : (tooth.valid_surfaces as ToothSurface[]).map((s) => [s, severityForSurface(surfaceConditions, s)] as const).filter((e): e is readonly [ToothSurface, Severity] => e[1] !== null);
  // 021 US5 (MVP v1.16 drawing additions): caries depth as fill strength, secondary rings, the under-crown band, lesion types.
  const rings = status === 'missing' ? [] : secondaryRings(tooth.conditions);
  const underCrown = status === 'missing' ? null : underCrownSeverity(tooth.conditions);
  const band = crownMarginBand(art);
  const fillSurfaces: ToothSurface[] = work.fill && work.fill !== 'whole' ? [...work.fill] : [];
  const plannedFillSurfaces: ToothSurface[] = planned.fill && planned.fill !== 'whole' ? [...planned.fill] : [];

  const lineClass = selected
    ? 'stroke-primary'
    : severity === 'active'
      ? 'stroke-danger'
      : severity === 'monitoring'
        ? 'stroke-warning'
        : status === 'implant'
          ? 'stroke-info'
          : 'stroke-text-faint group-hover:stroke-primary';
  const bodyClass = selected ? 'fill-primary-soft' : status === 'implant' ? 'fill-info-bg' : 'fill-surface group-hover:fill-primary-soft';
  const outlineStroke = selected ? 2 : 1.2;
  const dash = shifted || missing ? '6 5' : undefined;
  const retainedRoot = of('radix').length > 0;

  const paths = (list: string[] | undefined, props: Record<string, unknown>) => list?.map((d, i) => <path key={i} d={d} {...props} />);
  const cross = (dx: number, dy: number, cls: string, extra: Record<string, unknown> = {}) =>
    [
      [-1, -1, 1, 1],
      [-1, 1, 1, -1],
    ].map(([ax, ay, bx, by]) => (
      <line key={`${ax}${ay}`} x1={crownCentre.x + ax * dx} y1={crownCentre.y + ay * dy} x2={crownCentre.x + bx * dx} y2={crownCentre.y + by * dy} className={cls} strokeWidth={2} strokeLinecap="round" {...extra} />
    ));

  const crossOf = (surface: ToothSurface) => {
    const sev = status === 'missing' ? null : severityForSurface(surfaceConditions, surface);
    const depth = sev ? depthForSurface(tooth.conditions, surface) : 0;
    const filled = work.fill === 'whole' || (work.fill instanceof Set && work.fill.has(surface));
    const plannedFilled = planned.fill === 'whole' || (planned.fill instanceof Set && planned.fill.has(surface));
    return { sev, depth, filled, plannedFilled };
  };

  return (
    <>
      <g
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={toothAria(label, status, t)}
        data-tooth-number={tooth.tooth_number}
        data-template={template}
        data-band={placed.band}
        data-column={placed.column}
        data-primary-art={deciduous ? (usesPrimary ? 'milk' : 'scaled') : undefined}
        className="group cursor-pointer outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        onClick={activation.onClick}
        onKeyDown={activation.onKeyDown}
      >
        <title>{tooltip}</title>
        <g transform={place}>
          <g transform={shift} data-status={missing ? 'missing' : shifted ? status : undefined} opacity={missing ? 0.4 : shifted ? 0.7 : undefined}>
            {/* The tooth itself: whole outline, a crown only (implant, pontic), or a retained root's ghost crown. */}
            {implantDrawn ? (
              <>
                <path d={art.outline} clipPath={clip('crown')} className={cn('fill-info-bg', lineClass)} strokeWidth={outlineStroke} strokeLinejoin="round" />
                <g data-work="implant">{paths(layers.implant, { className: 'fill-info-bg stroke-info', strokeWidth: 0.8 })}</g>
              </>
            ) : work.pontic ? (
              <path d={art.outline} clipPath={clip('crown')} data-work="pontic" className={cn('fill-accent-soft', lineClass)} strokeWidth={outlineStroke} strokeLinejoin="round" />
            ) : retainedRoot ? (
              <>
                <path d={art.outline} clipPath={clip('crown')} className="fill-none stroke-text-faint" strokeWidth={1} strokeDasharray="3 3" opacity={0.6} />
                <g data-condition-glyph="radix">{paths(layers.radix, { className: cn('fill-accent-soft', lineClass), strokeWidth: outlineStroke, strokeLinejoin: 'round' })}</g>
              </>
            ) : (
              <path d={art.outline} className={cn('transition-colors duration-fast ease-ds', bodyClass, lineClass)} strokeWidth={outlineStroke} strokeLinejoin="round" strokeDasharray={dash} />
            )}
            {!implantDrawn && !work.pontic && !retainedRoot && paths(art.pulp, { className: 'fill-none stroke-text-faint', strokeWidth: 0.6, opacity: 0.7 })}

            {/* Surface conditions and work, tinted inside the outline. */}
            {coloured.length > 0 && (
              <g clipPath={clip('out')}>
                {coloured.map(([surface, sev]) => {
                  if (!zones[surface]) return null;
                  const depth = depthForSurface(tooth.conditions, surface);
                  return (
                    <polygon
                      key={surface}
                      data-surface={surface}
                      data-depth={depth || undefined}
                      points={zones[surface]}
                      opacity={depth ? undefined : 0.7}
                      className={cn(severityClass(sev), depth ? DEPTH_FILL[depth] : undefined)}
                    />
                  );
                })}
              </g>
            )}
            {work.fill === 'whole' && <path d={art.outline} clipPath={clip('crown')} data-work="fill" data-fill-surface="whole" opacity={0.55} className="fill-accent" />}
            {fillSurfaces.length > 0 && (
              <g clipPath={clip('out')}>
                {fillSurfaces.map((surface) =>
                  zones[surface] ? <polygon key={surface} data-work="fill" data-fill-surface={surface} points={zones[surface]} opacity={0.55} className="fill-accent" /> : null,
                )}
              </g>
            )}
            {rings.length > 0 && (
              <g clipPath={clip('out')}>
                {rings.map(({ surface, severity }) =>
                  surface === 'whole' ? (
                    <path key={surface} d={art.outline} clipPath={clip('crown')} data-detail="secondary" data-ring-surface="whole" className={cn('fill-none', severityStroke(severity))} strokeWidth={2.4} />
                  ) : zones[surface] ? (
                    <polygon key={surface} data-detail="secondary" data-ring-surface={surface} points={zones[surface]} className={cn('fill-none', severityStroke(severity))} strokeWidth={1.6} strokeLinejoin="round" />
                  ) : null,
                )}
              </g>
            )}

            {/* Root-level condition glyphs (MVP §10 Chart Styles). */}
            {of('pulp').length > 0 && (
              <g data-condition-glyph="pulp" opacity={0.65} clipPath={clip('out')}>
                {paths(art.pulp, { className: severityClass(worst(of('pulp'))) })}
              </g>
            )}
            {of('apex').map((c) =>
              c.condition === 'periapical_lesion' && c.lesion_type && layers.lesion ? (
                <g key={c.id} data-condition-glyph="apex" data-lesion-type={c.lesion_type}>
                  <LesionShape type={c.lesion_type} paths={layers.lesion} severity={c.status === 'active' ? 'active' : 'monitoring'} />
                </g>
              ) : (
                <g key={c.id} data-condition-glyph="apex" opacity={0.7}>
                  {paths(c.condition === 'abscess' ? layers.abscess : layers.lesion, { className: severityClass(c.status === 'active' ? 'active' : 'monitoring') })}
                </g>
              ),
            )}
            {of('neck').map((c) => (
              <g key={c.id} data-condition-glyph="neck" opacity={0.75}>
                {paths(c.condition === 'root_caries' ? layers.rootCaries : layers.calculus, { className: severityClass(c.status === 'active' ? 'active' : 'monitoring') })}
              </g>
            ))}
            {of('root').length > 0 && (
              <path d={art.outline} clipPath={clip('root')} data-condition-glyph="root" opacity={0.45} className={severityClass(worst(of('root')))} />
            )}

            {/* Existing work. */}
            {hasCap && <g data-work="cap">{paths(layers.cap, { className: 'fill-accent-soft stroke-accent', strokeWidth: 1, opacity: 0.85 })}</g>}
            {underCrown && (
              <rect
                data-detail="under_crown"
                x={band.x}
                y={band.y}
                width={band.width}
                height={band.height}
                clipPath={clip('out')}
                opacity={0.85}
                className={severityClass(underCrown)}
              />
            )}
            {work.veneer && <g data-work="veneer">{paths(layers.veneer, { className: 'fill-none stroke-accent', strokeWidth: 1.6 })}</g>}
            {work.canal && <g data-work="canal">{paths(layers.canal, { className: 'fill-accent stroke-none' })}</g>}
            {work.post && <g data-work="post">{paths(layers.post, { className: 'fill-text-secondary stroke-none' })}</g>}
            {work.generic && <circle data-marker="procedure" cx={crownCentre.x} cy={crownCentre.y} r={5} className="fill-primary stroke-surface" strokeWidth={1.5} />}
            {missing && cross(9, 9, 'stroke-text-secondary')}

            {/* 011 US5 — the planned layer: the same shapes, dashed primary. */}
            {planned.fill === 'whole' && (
              <path d={art.outline} clipPath={clip('crown')} data-planned="fill" data-fill-surface="whole" className={PLANNED_SHAPE} strokeWidth={1.2} strokeDasharray="4 3" />
            )}
            {plannedFillSurfaces.length > 0 && (
              <g clipPath={clip('out')}>
                {plannedFillSurfaces.map((surface) =>
                  zones[surface] ? <polygon key={surface} data-planned="fill" data-fill-surface={surface} points={zones[surface]} className={PLANNED_SHAPE} strokeWidth={1.2} strokeDasharray="4 3" /> : null,
                )}
              </g>
            )}
            {planned.ring && !planned.pontic && !planned.implant && (
              <g data-planned="cap">{paths(layers.cap, { className: PLANNED_SHAPE, strokeWidth: 1.2, strokeDasharray: '4 3' })}</g>
            )}
            {planned.veneer && <g data-planned="veneer">{paths(layers.veneer, { className: 'fill-none stroke-primary', strokeWidth: 1.6, strokeDasharray: '4 3' })}</g>}
            {planned.canal && <g data-planned="canal">{paths(layers.canal, { className: 'fill-primary-light stroke-primary', strokeWidth: 0.8, strokeDasharray: '3 2' })}</g>}
            {planned.post && <g data-planned="post">{paths(layers.post, { className: 'fill-primary-light stroke-primary', strokeWidth: 0.8, strokeDasharray: '3 2' })}</g>}
            {planned.implant && <g data-planned="implant">{paths(layers.implant, { className: PLANNED_SHAPE, strokeWidth: 1, strokeDasharray: '4 3' })}</g>}
            {planned.pontic && <path d={art.outline} clipPath={clip('crown')} data-planned="pontic" className={PLANNED_SHAPE} strokeWidth={1.2} strokeDasharray="4 3" />}
            {planned.extraction && cross(10, 10, 'stroke-primary', { 'data-planned': 'extraction', strokeDasharray: '4 3' })}
            {planned.marker && (
              <circle data-planned="marker" cx={crownCentre.x + 10} cy={crownCentre.y - 10} r={4} className="fill-surface stroke-primary" strokeWidth={1.5} strokeDasharray="2 2" />
            )}
          </g>
        </g>

        {/* The five-surface top view: every zone is also a click target that pre-fills *Add condition* (FR-016). */}
        <g transform={`translate(${x} ${crossY}) ${quadrantTransformFor(quadrant) ?? ''}`} opacity={missing ? 0.4 : undefined}>
          {(Object.entries(crossBase) as [ToothSurface, string][]).map(([surface, points]) => {
            const { sev, depth, filled, plannedFilled } = crossOf(surface);
            return (
              <polygon
                key={surface}
                data-cross-surface={surface}
                data-depth={depth || undefined}
                points={points}
                strokeWidth={selected ? 1.5 : 1}
                strokeDasharray={plannedFilled ? '3 2' : undefined}
                opacity={depth ? undefined : sev ? 0.75 : filled ? 0.55 : 1}
                className={cn(
                  'transition-colors duration-fast ease-ds',
                  sev ? severityClass(sev) : filled ? 'fill-accent' : 'fill-surface group-hover:fill-primary-soft',
                  depth ? DEPTH_FILL[depth] : undefined,
                  selected || plannedFilled ? 'stroke-primary' : 'stroke-text-faint',
                )}
                onClick={(e) => {
                  e.stopPropagation();
                  activation.activateWith(e, { surface });
                }}
              />
            );
          })}
          {rings.map(({ surface, severity }) => {
            const points = surface === 'whole' ? CROSS_OUTLINE : crossBase[surface];
            return points ? (
              <polygon
                key={`ring-${surface}`}
                data-detail="secondary"
                data-ring-surface={surface}
                points={points}
                className={cn('pointer-events-none fill-none', severityStroke(severity))}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            ) : null;
          })}
        </g>
        {docCount > 0 && <DocsGlyph x={x + COL_W / 2 - 8} y={upper ? rootEndY + 9 : rootEndY - 9} />}
      </g>
      <text
        x={x}
        y={labelY}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={label.length > 2 ? 11 : 13}
        aria-hidden="true"
        className={cn('pointer-events-none', selected ? 'fill-primary font-semibold' : 'fill-text-secondary')}
      >
        {label}
      </text>
    </>
  );
}

export const SideTooth = memo(SideToothBase);
