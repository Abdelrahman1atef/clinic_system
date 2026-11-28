import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tooth, ToothConditionType, ToothWorkItem } from '../../../api/dental';
import { cn } from '../../ui';
import type { ChartSelectExtra } from '../chartView';
import { toothAria, toothTooltip } from '../chartText';
import {
  DEPTH_FILL, arrowHead, depthForSurface, failedRestorationsOf, mobilityMarkOf, orthoMarksOfTooth, periImplantOf, rotationArc, secondaryRings, severityForSurface,
  toothSeverity, underCrownSeverity, type FailedRestorations, type Severity,
} from '../geometry';
import { isUnrecordedTooth, type ToothSurface } from '../teeth';
import { useToothActivation } from '../useToothActivation';
import { MATERIAL_FILL, fillClassOf, plannedWorkOf, workOf } from '../work';
import { MobilityMark } from '../MobilityMark';
import {
  apicoectomyCut, burstPoints, canalHalfIdFor, crownMarginBand, hatchIdFor, implantBoneLoss, implantGumCuffs, lesionEllipse, pathBounds,
} from './glyphs';
import { COL_W, SIGNS, quadrantTransformFor, type PlacedTooth } from './layout';
import { PRIMARY_FALLBACK_SCALE, SIDE_TEMPLATES, type SideArt } from './toothSideShapes';
import { CROSS_SIZE, crossZones, sideZones } from './zones';

const NO_WORK = workOf({ status: 'present', procedures: [] });
const NO_PLANNED = plannedWorkOf({ status: 'present', planned: [] });

/** Ids of the per-template clip paths that `AnatomicalChart` puts in `<defs>` (one set per drawing, not per tooth). */
export type ClipRegion = 'out' | 'crown' | 'root';
export const clipIdFor = (uid: string, template: string, primary: boolean, region: ClipRegion) => `${uid}-${template}-${primary ? 'm' : 'p'}-${region}`;
const NO_FAILED: FailedRestorations = { leakage: null, defects: [], contacts: [] };

/** Hidden-surface conditions that draw a glyph on the root end, and where. 021 US7: peri-implant disease around the fixture. */
const GLYPH_OF: Partial<Record<ToothConditionType, 'pulp' | 'apex' | 'neck' | 'root' | 'radix' | 'fixture'>> = {
  pulpitis: 'pulp',
  pulp_necrosis: 'pulp',
  periapical_lesion: 'apex',
  abscess: 'apex',
  root_caries: 'neck',
  calculus: 'neck',
  resorption: 'root',
  retained_root: 'radix',
  peri_implant_mucositis: 'fixture',
  peri_implantitis: 'fixture',
};

const ORTHO_STROKE = 'stroke-text-secondary';
const ORTHO_FILL = 'fill-text-secondary';

/**
 * 021 US7 (MVP v1.16 *drawing additions*, FR-047): the orthodontic markers in a side view's own frame (apex up, crown
 * down) — a bracket on the crown's face with its wire, a band around the crown's neck third, an arrow across the crown's
 * occlusal third toward the drift, an arrow along the root toward the crown (extrusion) or the apex (intrusion).
 */
function OrthoSide({ tooth, art, clip }: { tooth: Tooth; art: SideArt; clip: string }) {
  const crownHeight = art.tipY - art.cejY;
  const cx = art.width / 2;
  const midY = art.cejY + crownHeight / 2;
  const driftY = art.cejY + crownHeight * 0.85;
  const driftSign = tooth.ortho_drift === 'mesial' ? art.mesialSign : -art.mesialSign;
  const span = art.width * 0.28;
  const rootLength = Math.min(18, (art.cejY - pathBounds(art.outline).minY) * 0.45);
  const [rootFrom, rootTo] = tooth.ortho_vertical === 'extrusion' ? [art.cejY - 4 - rootLength, art.cejY - 4] : [art.cejY - 4, art.cejY - 4 - rootLength];
  return (
    <>
      {tooth.ortho_appliance === 'band' && (
        <rect
          data-ortho="band"
          x={0}
          y={art.cejY + crownHeight * 0.1}
          width={art.width}
          height={crownHeight * 0.36}
          clipPath={clip}
          fillOpacity={0.3}
          className={cn(ORTHO_FILL, ORTHO_STROKE)}
          strokeWidth={1.2}
        />
      )}
      {tooth.ortho_appliance === 'bracket' && (
        <g data-ortho="bracket">
          <line x1={0} x2={art.width} y1={midY} y2={midY} clipPath={clip} className={ORTHO_STROKE} strokeWidth={1} />
          <rect x={cx - 3.5} y={midY - 3.5} width={7} height={7} rx={1} className={cn(ORTHO_FILL, 'stroke-surface')} strokeWidth={0.8} />
        </g>
      )}
      {tooth.ortho_drift && (
        <g data-ortho="drift" data-direction={tooth.ortho_drift} className={cn(ORTHO_STROKE, ORTHO_FILL)}>
          <line x1={cx - driftSign * span} x2={cx + driftSign * (span - 2)} y1={driftY} y2={driftY} strokeWidth={1.4} />
          <polygon points={arrowHead(cx + driftSign * span, driftY, driftSign, 0, 4)} className="stroke-none" />
        </g>
      )}
      {tooth.ortho_vertical && (
        <g data-ortho="vertical" data-direction={tooth.ortho_vertical} className={cn(ORTHO_STROKE, ORTHO_FILL)}>
          <line x1={cx} x2={cx} y1={rootFrom} y2={rootTo + Math.sign(rootFrom - rootTo) * 2} strokeWidth={1.4} />
          <polygon points={arrowHead(cx, rootTo, 0, Math.sign(rootTo - rootFrom), 4)} className="stroke-none" />
        </g>
      )}
    </>
  );
}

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

/** 021 US7: the rotation arrow around the top view (one shape, in the cross's frame). */
const ROTATION = rotationArc(0, 0, CROSS_HALF + 3, 4);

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
  /** 021 US6: spanning work placed on another tooth that covers this one. */
  covering?: readonly ToothWorkItem[];
  /** 021 US7: the `ortho` display layer is on — draw the orthodontic markers. */
  showOrtho?: boolean;
  /** 021 US8 (FR-057): the `pulp` layer — a healthy pulp drawn filled. */
  showPulp?: boolean;
  /** 021 US8 (FR-057): the `bone` layer — the bone level and the gum line across the column. */
  showBone?: boolean;
  /** 021 US8: Escape clears the selection. */
  onClear?: () => void;
}

/** 021 US8: the bone crest sits this far root-ward of the neck line, the gum margin this far crown-ward (art units ≈ 0.4 mm). */
const BONE_GAP = 5;
const GUM_OVERLAP = 1.5;

/** One tooth of the Advanced chart: the buccal side view with roots, the five-surface top view and the label. */
function SideToothBase({
  placed, uid, label, selected, onSelect, showExisting, showPlanned, docCount, covering, showOrtho = false, showPulp = false, showBone = false, onClear,
}: SideToothProps) {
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

  const unrecorded = isUnrecordedTooth(tooth);
  const work = showExisting && !unrecorded ? workOf(tooth, covering) : NO_WORK;
  const planned = showPlanned ? plannedWorkOf(tooth) : NO_PLANNED;
  const status = tooth.status;
  // 021 US6: a denture tooth over the gap stands in for the missing tooth, like a pontic.
  const dentureTooth = status === 'missing' && work.denture !== null && !work.pontic;
  const missing = status === 'missing' && !work.pontic && !dentureTooth;
  // MVP v1.16: a closed gap draws no ghost; a fresh socket the empty socket instead of the ghost and its cross.
  const closedGap = missing && tooth.missing_detail === 'closed_gap';
  const socket = missing && tooth.missing_detail === 'fresh_socket';
  const failed = status === 'missing' ? NO_FAILED : failedRestorationsOf(tooth.conditions);
  const shifted = status === 'impacted' || status === 'unerupted';
  const implantDrawn = status === 'implant' || work.implant;
  const hasCap = work.kinds.includes('crown') || work.kinds.includes('bridge_abutment');
  const open = status === 'missing' ? [] : tooth.conditions.filter((c) => c.status !== 'treated');
  const of = (glyph: 'pulp' | 'apex' | 'neck' | 'root' | 'radix') => open.filter((c) => GLYPH_OF[c.condition] === glyph);
  // 021 US7 (FR-045): peri-implant disease around a drawn fixture — bone loss by severity, the gum tinted for mucositis.
  const disease = implantDrawn ? periImplantOf(tooth.conditions) : null;
  const boneLoss = disease?.implantitis ? implantBoneLoss(layers, disease.implantitis.severity) : null;
  const gumCuffs = disease?.mucositis ? implantGumCuffs(layers) : [];
  const mobility = mobilityMarkOf(tooth);
  const ortho = showOrtho && orthoMarksOfTooth(tooth).length > 0;
  const severity = toothSeverity(tooth.conditions);
  // Conditions with their own root-level drawing (glyphs) do not also tint the whole crown.
  const surfaceConditions = tooth.conditions.filter((c) => !GLYPH_OF[c.condition]);

  const ariaLabel = unrecorded ? t('dental.tooth_unrecorded', { label }) : toothAria(label, status, t);
  const tooltip = unrecorded ? ariaLabel : toothTooltip({ tooth, label, work, planned, docCount }, t);
  const activation = useToothActivation((additive, extra) => (extra ? onSelect(tooth, additive, extra) : onSelect(tooth, additive)), { onClear });

  const { sx, sy } = SIGNS[quadrant];
  const k = scaled ? PRIMARY_FALLBACK_SCALE : 1;
  // Mesial always faces the midline: a template drawn the other way round is mirrored once more.
  const place = `translate(${x} ${occlusalY}) scale(${sx * art.mesialSign * k} ${sy * k}) translate(${-art.width / 2} ${-art.tipY})`;
  const crownHeight = art.tipY - art.cejY;
  const shift = shifted ? `translate(0 ${-Math.round(crownHeight * 0.35 * 10) / 10})` : undefined;
  const crownCentre = { x: art.width / 2, y: (art.cejY + art.tipY) / 2 };
  // 021 US6: the neck line and the crown's middle in chart coordinates — where spanning work runs across the columns.
  const neckY = Math.round((occlusalY - sy * k * crownHeight) * 10) / 10;
  const crownMidY = Math.round((occlusalY - (sy * k * crownHeight) / 2) * 10) / 10;
  const left = x - COL_W / 2;
  const cut = work.apicoectomy ? apicoectomyCut(art) : null;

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
  // 021 US8 (FR-057, rule 22 — display only): a natural tooth's pulp is "healthy" when nothing about it is drawn already —
  // no pulpitis or necrosis, no root canal (complete, incomplete or a dressing).
  const naturalBody = !implantDrawn && !work.pontic && !dentureTooth && !retainedRoot && !socket && !closedGap && !missing;
  const healthyPulp = showPulp && !unrecorded && naturalBody && of('pulp').length === 0 && !work.canal && !work.endo;
  // The bone level and the gum margin in chart coordinates (root-ward / crown-ward of the neck line).
  const boneY = Math.round((neckY - sy * k * BONE_GAP) * 10) / 10;
  const gumY = Math.round((neckY + sy * k * GUM_OVERLAP) * 10) / 10;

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
        role={unrecorded ? 'img' : 'button'}
        tabIndex={unrecorded ? undefined : 0}
        aria-pressed={unrecorded ? undefined : selected}
        aria-label={ariaLabel}
        data-tooth-number={tooth.tooth_number}
        data-template={template}
        data-band={placed.band}
        data-column={placed.column}
        data-primary-art={deciduous ? (usesPrimary ? 'milk' : 'scaled') : undefined}
        className={unrecorded ? 'opacity-40' : 'group cursor-pointer outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'}
        onClick={unrecorded ? undefined : activation.onClick}
        onKeyDown={unrecorded ? undefined : activation.onKeyDown}
      >
        <title>{tooltip}</title>
        {/* 021 US8 (FR-057): the bone layer — the alveolar bone behind the roots, from its crest to the end of the row. */}
        {showBone && (
          <rect
            data-layer="bone"
            x={left}
            y={Math.min(boneY, rootEndY)}
            width={COL_W}
            height={Math.abs(rootEndY - boneY)}
            fillOpacity={0.35}
            className="pointer-events-none fill-bone"
          />
        )}
        <g transform={place}>
          <g transform={shift} data-status={missing ? 'missing' : shifted ? status : undefined} opacity={missing ? 0.4 : shifted ? 0.7 : undefined}>
            {/* The tooth itself: whole outline, a crown only (implant, pontic), or a retained root's ghost crown. */}
            {implantDrawn ? (
              <>
                <path d={art.outline} clipPath={clip('crown')} className={cn('fill-info-bg', lineClass)} strokeWidth={outlineStroke} strokeLinejoin="round" />
                <g data-work="implant">{paths(layers.implant, { className: 'fill-info-bg stroke-info', strokeWidth: 0.8 })}</g>
              </>
            ) : work.pontic || dentureTooth ? (
              <path
                d={art.outline}
                clipPath={clip('crown')}
                data-work={work.pontic ? 'pontic' : 'denture-tooth'}
                className={cn('fill-accent-soft', lineClass)}
                strokeWidth={outlineStroke}
                strokeLinejoin="round"
              />
            ) : retainedRoot ? (
              <>
                <path d={art.outline} clipPath={clip('crown')} className="fill-none stroke-text-faint" strokeWidth={1} strokeDasharray="3 3" opacity={0.6} />
                <g data-condition-glyph="radix">{paths(layers.radix, { className: cn('fill-accent-soft', lineClass), strokeWidth: outlineStroke, strokeLinejoin: 'round' })}</g>
              </>
            ) : socket ? (
              <path d={art.outline} clipPath={clip('root')} data-missing-detail="fresh_socket" className="fill-surface-subtle stroke-text-secondary" strokeWidth={1.4} strokeDasharray="2 2" />
            ) : closedGap ? null : (
              <path d={art.outline} className={cn('transition-colors duration-fast ease-ds', bodyClass, lineClass)} strokeWidth={outlineStroke} strokeLinejoin="round" strokeDasharray={dash} />
            )}
            {!implantDrawn && !work.pontic && !dentureTooth && !retainedRoot && !socket && !closedGap && paths(art.pulp, { className: 'fill-none stroke-text-faint', strokeWidth: 0.6, opacity: 0.7 })}
            {healthyPulp && <g data-layer="pulp">{paths(art.pulp, { className: 'fill-pulp stroke-none', opacity: 0.6 })}</g>}
            {boneLoss && disease?.implantitis && (
              <g
                data-condition-glyph="bone-loss"
                data-severity={disease.implantitis.severity}
                data-depth={boneLoss.depth}
                className={severityClass(disease.implantitis.status)}
                opacity={0.6}
              >
                <polygon points={boneLoss.left} />
                <polygon points={boneLoss.right} />
              </g>
            )}
            {gumCuffs.length > 0 && disease?.mucositis && (
              <g data-condition-glyph="gum-tint" className={severityClass(disease.mucositis)} opacity={0.5}>
                {gumCuffs.map((cuff) => (
                  <rect key={cuff.x} x={cuff.x} y={cuff.y} width={cuff.width} height={cuff.height} rx={2} />
                ))}
              </g>
            )}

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
            {work.fill === 'whole' && (
              <path
                d={art.outline}
                clipPath={clip('crown')}
                data-work="fill"
                data-fill-surface="whole"
                data-material={work.fillMaterial.get('whole')}
                opacity={0.55}
                className={fillClassOf(work.fillMaterial.get('whole'))}
              />
            )}
            {fillSurfaces.length > 0 && (
              <g clipPath={clip('out')}>
                {fillSurfaces.map((surface) =>
                  zones[surface] ? (
                    <polygon
                      key={surface}
                      data-work="fill"
                      data-fill-surface={surface}
                      data-material={work.fillMaterial.get(surface)}
                      points={zones[surface]}
                      opacity={0.55}
                      className={fillClassOf(work.fillMaterial.get(surface))}
                    />
                  ) : null,
                )}
              </g>
            )}
            {/* 021 US6: a filling defect breaks the edge of its surfaces. */}
            {failed.defects.length > 0 && (
              <g clipPath={clip('out')}>
                {failed.defects.map(({ surface, severity: sev }) =>
                  surface === 'whole' ? (
                    <path key={surface} d={art.outline} clipPath={clip('crown')} data-detail="filling_defect" data-defect-surface="whole" className={cn('fill-none', severityStroke(sev))} strokeWidth={2} strokeDasharray="2 1.5" />
                  ) : zones[surface] ? (
                    <polygon key={surface} data-detail="filling_defect" data-defect-surface={surface} points={zones[surface]} className={cn('fill-none', severityStroke(sev))} strokeWidth={1.6} strokeDasharray="2 1.5" />
                  ) : null,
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
            {hasCap && (
              <g data-work="cap" data-material={work.ringMaterial ?? undefined}>
                {paths(layers.cap, { className: cn(work.ringMaterial ? MATERIAL_FILL[work.ringMaterial] : 'fill-accent-soft', 'stroke-accent'), strokeWidth: 1, opacity: 0.85 })}
              </g>
            )}
            {/* 021 US6: a crown preparation — the crown reduced to a stump on the neck — until a crown is recorded. */}
            {work.prep && (
              <path
                d={art.outline}
                clipPath={clip('crown')}
                data-work="prep"
                transform={`translate(${crownCentre.x} ${art.cejY}) scale(0.72) translate(${-crownCentre.x} ${-art.cejY})`}
                className="fill-surface-subtle stroke-accent"
                strokeWidth={1.4}
                strokeLinejoin="round"
              />
            )}
            {failed.leakage && (
              <line
                data-detail="leakage"
                x1={0}
                x2={art.width}
                y1={art.cejY + 1.5}
                y2={art.cejY + 1.5}
                clipPath={clip('out')}
                className={severityStroke(failed.leakage)}
                strokeWidth={2.4}
                strokeDasharray="3 2"
              />
            )}
            {failed.contacts.map(({ surface, severity: sev }) => {
              // Mesial faces +x when the drawing's mesialSign is +1; the gap mark sits just outside that edge.
              const side = surface === 'M' ? art.mesialSign : -art.mesialSign;
              const edge = side === 1 ? art.width : 0;
              return (
                <g key={surface} data-detail="open_contact" data-contact-surface={surface} className={severityStroke(sev)}>
                  {[1.5, 4].map((d) => (
                    <line key={d} x1={edge + side * d} x2={edge + side * d} y1={crownCentre.y - 5} y2={crownCentre.y + 5} strokeWidth={1.6} strokeLinecap="round" />
                  ))}
                </g>
              );
            })}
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
            {/* FR-044: the canal partly filled — an incomplete root filling solid, a medicated dressing hatched (in progress). */}
            {(work.endo === 'incomplete' || work.endo === 'dressing') && (
              <g data-work="canal-partial" data-endo={work.endo} clipPath={`url(#${canalHalfIdFor(uid, template, usesPrimary)})`}>
                {work.endo === 'incomplete'
                  ? paths(layers.canal, { className: 'fill-accent stroke-none' })
                  : paths(layers.canal, { fill: `url(#${hatchIdFor(uid)})`, className: 'stroke-accent', strokeWidth: 0.6 })}
              </g>
            )}
            {work.post && <g data-work="post">{paths(layers.post, { className: 'fill-text-secondary stroke-none' })}</g>}
            {/* 021 US6: an apicoectomy — the root tip cut off. */}
            {cut && (
              <g data-work="apicoectomy">
                <rect x={-2} y={cut.top} width={art.width + 4} height={cut.y - cut.top} className="fill-surface" />
                <line x1={0} x2={art.width} y1={cut.y} y2={cut.y} clipPath={clip('out')} className="stroke-accent" strokeWidth={1.4} strokeDasharray="2 1.5" />
              </g>
            )}
            {/* 021 US6: a healing abutment cap / a locator stud on the fixture. */}
            {work.abutment && <rect data-work="abutment" x={crownCentre.x - 5} y={art.cejY - 1} width={10} height={8} rx={2} className="fill-text-secondary" />}
            {work.locator && (
              <g data-work="locator" className="fill-text-secondary">
                <rect x={crownCentre.x - 2} y={art.cejY - 1} width={4} height={6} />
                <circle cx={crownCentre.x} cy={art.cejY + 7} r={3} />
              </g>
            )}
            {work.genericAdvanced && <circle data-marker="procedure" cx={crownCentre.x} cy={crownCentre.y} r={5} className="fill-primary stroke-surface" strokeWidth={1.5} />}
            {missing && !socket && !closedGap && cross(9, 9, 'stroke-text-secondary')}
            {/* 021 US7 (FR-047): the orthodontic layer. */}
            {ortho && (
              <g data-layer="ortho" className="pointer-events-none">
                <OrthoSide tooth={tooth} art={art} clip={clip('out')} />
              </g>
            )}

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

        {/* 021 US8 (FR-057): the bone crest and the gum margin across the column, so neighbouring columns join into lines. */}
        {showBone && (
          <g data-layer="bone-lines" className="pointer-events-none">
            <line x1={left} x2={left + COL_W} y1={boneY} y2={boneY} className="stroke-bone" strokeWidth={1.4} />
            <line x1={left} x2={left + COL_W} y1={gumY} y2={gumY} className="stroke-gum" strokeWidth={1.6} strokeLinecap="round" />
          </g>
        )}

        {/* 021 US6: spanning work runs across the columns at the neck line — the bar solid, a denture as a band in its
            material with dashed (removable) edges; neighbouring covered teeth join into one band. */}
        {work.bar && <rect data-work="bar" x={left} y={neckY - 2.5} width={COL_W} height={5} className="pointer-events-none fill-text-secondary" />}
        {work.denture && (
          <g data-work="denture" data-removable="true" data-material={work.denture.material ?? undefined} className="pointer-events-none">
            <rect x={left} y={neckY - 7} width={COL_W} height={14} fillOpacity={0.35} className={work.denture.material ? MATERIAL_FILL[work.denture.material] : 'fill-accent-soft'} />
            {[-7, 7].map((dy) => (
              <line key={dy} x1={left} x2={left + COL_W} y1={neckY + dy} y2={neckY + dy} className="stroke-accent" strokeWidth={1.2} strokeDasharray="4 3" />
            ))}
          </g>
        )}
        {/* MVP v1.16: a closed gap — no ghost, the neighbours' contact marked. */}
        {closedGap && (
          <g data-missing-detail="closed_gap" className="pointer-events-none fill-none stroke-text-secondary">
            {[-1, 1].map((side) => (
              <polyline
                key={side}
                points={`${x + side * 12},${crownMidY - 5} ${x + side * 5},${crownMidY} ${x + side * 12},${crownMidY + 5}`}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
          </g>
        )}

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
                  sev ? severityClass(sev) : filled ? fillClassOf(work.fillMaterial.get(surface) ?? work.fillMaterial.get('whole')) : 'fill-surface group-hover:fill-primary-soft',
                  depth ? DEPTH_FILL[depth] : undefined,
                  selected || plannedFilled ? 'stroke-primary' : 'stroke-text-faint',
                )}
                onClick={unrecorded ? undefined : (e) => {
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
          {/* 021 US7: a rotated tooth — a curved arrow around its top view. */}
          {ortho && tooth.ortho_rotated && (
            <g data-ortho="rotated" className={cn('pointer-events-none', ORTHO_STROKE, ORTHO_FILL)}>
              <path d={ROTATION.d} className="fill-none" strokeWidth={1.4} />
              <polygon points={ROTATION.head} className="stroke-none" />
            </g>
          )}
        </g>
        {!unrecorded && docCount > 0 && <DocsGlyph x={x + COL_W / 2 - 8} y={upper ? rootEndY + 9 : rootEndY - 9} />}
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
      {mobility && <MobilityMark x={x + 15} y={labelY} value={mobility} toothNumber={tooth.tooth_number} />}
    </>
  );
}

export const SideTooth = memo(SideToothBase);
