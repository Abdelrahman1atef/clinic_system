import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tooth, ToothWorkItem } from '../../api/dental';
import { cn } from '../ui';
import { isUnrecordedTooth, toothLabel, type LabelMode, type ToothSurface } from './teeth';
import { ARCH_HEIGHT, ARCH_WIDTH, CROWNS, type CrownShape, type Point } from './toothShapes';
import {
  CROWN_BY_SLOT, DEPTH_FILL, ZONES, arrowHead, depthForSurface, detailMarksOf, failedRestorationsOf, mobilityMarkOf, orthoMarksOf, orthoMarksOfTooth, placementOf,
  pointOn, rotationArc, round, secondaryRings, severityForSurface, toothSeverity, underCrownSeverity, type FailedRestorations, type Severity,
} from './geometry';
import {
  MATERIAL_STROKE, bridgeConnectors, coveringWorkOf, fillClassOf, plannedBridgeConnectors, plannedWorkOf, spanConnectors, workLegendOf, workOf,
} from './work';
import { DEFAULT_CHART_LAYERS, type ChartViewProps, type ChartSelectExtra, type WorkView } from './chartView';
import { toothAria, toothTooltip } from './chartText';
import { useToothActivation } from './useToothActivation';
import { ChartLegend } from './ChartLegend';
import { MobilityMark } from './MobilityMark';

export type { LabelMode };

export type { WorkView };

/** Basic's props are the shared chart contract (016 contracts/ui.md §1). */
export type OdontogramProps = ChartViewProps;

const QUADRANTS = [1, 2, 3, 4] as const;

/** Quadrant 1 is drawn as-is; the others are its mirror images (patient's right on the viewer's left).
 * `height` is the arch height: the lower quadrants are reflected across its midline. */
const quadrantTransform = (quadrant: number, height: number) =>
  ({
    1: undefined,
    2: `scale(-1, 1) translate(${-ARCH_WIDTH}, 0)`,
    3: `scale(-1, -1) translate(${-ARCH_WIDTH}, ${-height})`,
    4: `scale(1, -1) translate(0, ${-height})`,
  })[quadrant];
const mirror = (p: Point, quadrant: number, height: number): Point => ({
  x: quadrant === 2 || quadrant === 3 ? ARCH_WIDTH - p.x : p.x,
  y: quadrant === 3 || quadrant === 4 ? height - p.y : p.y,
});

/** A deciduous-only chart uses the five front slots, so the arches are drawn closer together. */
const CHILD_ARCH_HEIGHT = 2 * Math.max(...CROWNS.filter((c) => c.slot <= 5).map((c) => c.bounds.y + c.bounds.height)) + 90;

/** Deciduous teeth on a mixed-dentition chart sit on an inner ring, scaled toward the centre. */
const INNER_SCALE = 0.6;
const CENTER: Point = { x: ARCH_WIDTH / 2, y: ARCH_HEIGHT / 2 };
const INNER_TRANSFORM = `translate(${CENTER.x}, ${CENTER.y}) scale(${INNER_SCALE}) translate(${-CENTER.x}, ${-CENTER.y})`;
const toInner = (p: Point): Point => ({ x: CENTER.x + (p.x - CENTER.x) * INNER_SCALE, y: CENTER.y + (p.y - CENTER.y) * INNER_SCALE });

const PAD_X = 36;
const PAD_Y = 30;

const crossFor = (crown: CrownShape) => {
  const d = crown.radius * 0.5;
  return [
    [pointOn(crown, -d, -d), pointOn(crown, d, d)],
    [pointOn(crown, -d, d), pointOn(crown, d, -d)],
  ];
};

/** Existing-work shapes in the crown's own frame (research R32): a ring just outside the outline and a
 * veneer arc along the buccal (cheek) edge — both follow the quadrant mirror like the zones do. */
const scaledAbout = (crown: CrownShape, k: number) =>
  `translate(${crown.center.x} ${crown.center.y}) scale(${k}) translate(${-crown.center.x} ${-crown.center.y})`;
const ringTransform = (crown: CrownShape) => scaledAbout(crown, 1.14);
/** 021 US5: caries under a crown — a band at the crown margin, between the outline and a crown's ring; a whole-tooth
 * secondary caries rings the inside of the outline. */
const marginTransform = (crown: CrownShape) => scaledAbout(crown, 1.06);
const innerRingTransform = (crown: CrownShape) => scaledAbout(crown, 0.86);
const severityStroke = (severity: Severity) => (severity === 'active' ? 'stroke-danger' : 'stroke-warning');
const veneerArc = (crown: CrownShape) => {
  const r = crown.radius;
  const from = pointOn(crown, -0.7 * r, 0.95 * r);
  const control = pointOn(crown, 0, 1.2 * r);
  const to = pointOn(crown, 0.7 * r, 0.95 * r);
  return `M ${from.x} ${from.y} Q ${control.x} ${control.y} ${to.x} ${to.y}`;
};

/** 021 US6: the crown-level marks of the v1.16 work and states, drawn in the crown's own frame like the zones. */
const prepTransform = (crown: CrownShape) => scaledAbout(crown, 0.7);
const dentureTransform = (crown: CrownShape) => scaledAbout(crown, 1.24);
const line = (from: Point, to: Point) => ({ x1: from.x, y1: from.y, x2: to.x, y2: to.y });
/** A short chevron on the M-D axis pointing at the centre, from `side` (+1 mesial, -1 distal). */
const chevron = (crown: CrownShape, side: 1 | -1) => {
  const r = crown.radius;
  return [pointOn(crown, side * 0.62 * r, -0.28 * r), pointOn(crown, side * 0.3 * r, 0), pointOn(crown, side * 0.62 * r, 0.28 * r)].map((p) => `${p.x},${p.y}`).join(' ');
};
/** An open contact: two short strokes just outside the mesial (+1) or distal (-1) edge. */
const contactStrokes = (crown: CrownShape, side: 1 | -1) =>
  [1.1, 1.24].map((k) => line(pointOn(crown, side * k * crown.radius, -0.3 * crown.radius), pointOn(crown, side * k * crown.radius, 0.3 * crown.radius)));
const NO_FAILED: FailedRestorations = { leakage: null, defects: [], contacts: [] };

/** 015 R17: a small page glyph at the crown's lower-left (-0.6r, 0.6r) — a tooth with X-rays or photos. */
function DocsGlyph({ crown }: { crown: CrownShape }) {
  const at = pointOn(crown, -crown.radius * 0.6, crown.radius * 0.6);
  return (
    <g data-marker="docs" className="pointer-events-none">
      <rect x={round(at.x - 4)} y={round(at.y - 5)} width={8} height={10} rx={1.5} className="fill-surface stroke-info" strokeWidth={1.5} />
      <line x1={round(at.x - 2)} y1={round(at.y - 1)} x2={round(at.x + 2)} y2={round(at.y - 1)} className="stroke-info" strokeWidth={1} strokeLinecap="round" />
      <line x1={round(at.x - 2)} y1={round(at.y + 2)} x2={round(at.x + 2)} y2={round(at.y + 2)} className="stroke-info" strokeWidth={1} strokeLinecap="round" />
    </g>
  );
}

interface CrownProps {
  tooth: Tooth;
  crown: CrownShape;
  clipId: string;
  label: string;
  selected: boolean;
  onSelect: (additive: boolean, extra?: ChartSelectExtra) => void;
  showExisting: boolean;
  showPlanned: boolean;
  docCount: number;
  /** 021 US6: spanning work placed on another tooth that covers this one. */
  covering?: readonly ToothWorkItem[];
  /** 021 US7: the `ortho` display layer is on — draw the orthodontic markers. */
  showOrtho?: boolean;
  /** 021 US8: Escape clears the selection. */
  onClear?: () => void;
}

const NO_WORK = workOf({ status: 'present', procedures: [] });
const NO_PLANNED = plannedWorkOf({ status: 'present', planned: [] });

const ORTHO_STROKE = 'stroke-text-secondary';
const ORTHO_FILL = 'fill-text-secondary';
/** A band: a metal ring hugging the crown, inside a crown's ring. */
const bandTransform = (crown: CrownShape) => scaledAbout(crown, 1.09);
const pointsOf = (list: Point[]) => list.map((p) => `${p.x},${p.y}`).join(' ');

/**
 * 021 US7 (MVP v1.16 *drawing additions*, FR-047): the orthodontic markers on the occlusal crown, in its own frame — a
 * bracket on the buccal face with its wire, a band around the crown, an arrow along the mesio-distal axis toward the
 * drift, extrusion (out of the page: a dot) or intrusion (into it: a cross) in a ring at the centre, and a curved arrow
 * around that ring for a rotation.
 */
function OrthoCrown({ tooth, crown }: { tooth: Tooth; crown: CrownShape }) {
  const r = crown.radius;
  const s = 0.15 * r;
  const centre = crown.center;
  const driftSign = tooth.ortho_drift === 'mesial' ? 1 : -1;
  const driftFrom = pointOn(crown, -driftSign * 0.45 * r, -0.62 * r);
  const driftTo = pointOn(crown, driftSign * 0.45 * r, -0.62 * r);
  const driftDir = { x: driftTo.x - driftFrom.x, y: driftTo.y - driftFrom.y };
  const ring = 0.2 * r;
  const rotation = rotationArc(centre.x, centre.y, 0.38 * r, 4);
  return (
    <g data-layer="ortho" className="pointer-events-none">
      {tooth.ortho_appliance === 'band' && <path data-ortho="band" d={crown.outline} transform={bandTransform(crown)} className={cn('fill-none', ORTHO_STROKE)} strokeWidth={2.5} />}
      {tooth.ortho_appliance === 'bracket' && (
        <g data-ortho="bracket">
          <line {...line(pointOn(crown, -0.85 * r, 0.62 * r), pointOn(crown, 0.85 * r, 0.62 * r))} className={ORTHO_STROKE} strokeWidth={1.5} />
          <polygon
            points={pointsOf([pointOn(crown, -s, 0.62 * r - s), pointOn(crown, s, 0.62 * r - s), pointOn(crown, s, 0.62 * r + s), pointOn(crown, -s, 0.62 * r + s)])}
            className={cn(ORTHO_FILL, 'stroke-surface')}
            strokeWidth={1}
          />
        </g>
      )}
      {tooth.ortho_drift && (
        <g data-ortho="drift" data-direction={tooth.ortho_drift} className={cn(ORTHO_STROKE, ORTHO_FILL)}>
          <line {...line(driftFrom, driftTo)} strokeWidth={2} />
          <polygon points={arrowHead(driftTo.x, driftTo.y, driftDir.x, driftDir.y, 5)} className="stroke-none" />
        </g>
      )}
      {tooth.ortho_vertical && (
        <g data-ortho="vertical" data-direction={tooth.ortho_vertical} className={ORTHO_STROKE}>
          <circle cx={centre.x} cy={centre.y} r={round(ring)} className="fill-surface" strokeWidth={1.5} />
          {tooth.ortho_vertical === 'extrusion' ? (
            <circle cx={centre.x} cy={centre.y} r={round(ring * 0.3)} className={cn(ORTHO_FILL, 'stroke-none')} />
          ) : (
            [[-1, -1, 1, 1], [-1, 1, 1, -1]].map(([ax, ay, bx, by]) => (
              <line key={`${ax}${ay}`} x1={round(centre.x + ax * ring * 0.6)} y1={round(centre.y + ay * ring * 0.6)} x2={round(centre.x + bx * ring * 0.6)} y2={round(centre.y + by * ring * 0.6)} strokeWidth={1.5} />
            ))
          )}
        </g>
      )}
      {tooth.ortho_rotated && (
        <g data-ortho="rotated" className={cn(ORTHO_STROKE, ORTHO_FILL)}>
          <path d={rotation.d} className="fill-none" strokeWidth={1.75} />
          <polygon points={rotation.head} className="stroke-none" />
        </g>
      )}
    </g>
  );
}

/** One tooth: react-odontogram's crown (fill, shading, outline, highlight lines) plus our status and surface layers. */
function Crown({ tooth, crown, clipId, label, selected, onSelect, showExisting, showPlanned, docCount, covering, showOrtho = false, onClear }: CrownProps) {
  const { t } = useTranslation();
  const severity = toothSeverity(tooth.conditions);
  const unrecorded = isUnrecordedTooth(tooth);
  const work = showExisting && !unrecorded ? workOf(tooth, covering) : NO_WORK;
  const planned = showPlanned ? plannedWorkOf(tooth) : NO_PLANNED;
  // A pontic — or, 021 US6, a denture tooth over the gap — stands in for the missing tooth: drawn solid, without the
  // missing cross (contract odontogram-work.md).
  const dentureTooth = tooth.status === 'missing' && work.denture !== null && !work.pontic;
  const missing = tooth.status === 'missing' && !work.pontic && !dentureTooth;
  // 021 US6 (MVP v1.16): a closed gap draws no ghost; a fresh socket an open socket instead of the cross.
  const closedGap = missing && tooth.missing_detail === 'closed_gap';
  const socket = missing && tooth.missing_detail === 'fresh_socket';
  const failed = tooth.status === 'missing' ? NO_FAILED : failedRestorationsOf(tooth.conditions);
  const dashed = missing || tooth.status === 'impacted' || tooth.status === 'unerupted';
  const implant = tooth.status === 'implant';

  const lineClass = selected
    ? 'stroke-primary'
    : severity === 'active'
      ? 'stroke-danger'
      : severity === 'monitoring'
        ? 'stroke-warning'
        : implant
          ? 'stroke-info'
          : 'stroke-text-faint group-hover:stroke-primary';
  const shadeClass = selected
    ? 'fill-primary-soft opacity-100'
    : implant
      ? 'fill-info-bg opacity-100'
      : 'fill-primary-soft opacity-0 group-hover:opacity-100';

  const zones = ZONES.get(crown.slot)!;
  const fillSurfaces: ToothSurface[] = work.fill && work.fill !== 'whole' ? [...work.fill].filter((surface) => surface in zones) : [];
  const plannedFillSurfaces: ToothSurface[] = planned.fill && planned.fill !== 'whole' ? [...planned.fill].filter((surface) => surface in zones) : [];
  const coloured = tooth.status === 'missing'
    ? []
    : (tooth.valid_surfaces as ToothSurface[])
        .map((surface) => [surface, severityForSurface(tooth.conditions, surface)] as const)
        .filter((entry): entry is readonly [ToothSurface, Severity] => entry[1] !== null);
  // 021 US5 (MVP v1.16 drawing additions): caries depth as fill strength, secondary rings, the under-crown band.
  const rings = tooth.status === 'missing' ? [] : secondaryRings(tooth.conditions);
  const underCrown = tooth.status === 'missing' ? null : underCrownSeverity(tooth.conditions);

  const ariaLabel = unrecorded ? t('dental.tooth_unrecorded', { label }) : toothAria(label, tooth.status, t);
  const tooltip = unrecorded ? ariaLabel : toothTooltip({ tooth, label, work, planned, docCount }, t);
  const activation = useToothActivation(onSelect, { onClear });

  return (
    <g
      role={unrecorded ? 'img' : 'button'}
      tabIndex={unrecorded ? undefined : 0}
      aria-pressed={unrecorded ? undefined : selected}
      aria-label={ariaLabel}
      data-tooth-number={tooth.tooth_number}
      className={cn(
        unrecorded ? 'opacity-40' : 'group cursor-pointer outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        !unrecorded && (missing ? 'opacity-40' : dashed ? 'opacity-70' : ''),
      )}
      onClick={unrecorded ? undefined : activation.onClick}
      onKeyDown={unrecorded ? undefined : activation.onKeyDown}
    >
      <title>{tooltip}</title>
      {/* 021 US6: a denture or overdenture over the tooth — a band around the crown in its material, with a dashed (removable) edge. */}
      {work.denture && (
        <path
          d={crown.outline}
          data-work="denture"
          data-removable="true"
          data-material={work.denture.material ?? undefined}
          transform={dentureTransform(crown)}
          fillOpacity={0.35}
          className={cn(work.denture.material ? fillClassOf(work.denture.material) : 'fill-accent-soft', 'stroke-accent')}
          strokeWidth={1.5}
          strokeDasharray="5 3"
        />
      )}
      <path
        d={crown.outline}
        className={work.pontic || dentureTooth ? 'fill-accent-soft' : 'fill-surface'}
        data-work={work.pontic ? 'pontic' : dentureTooth ? 'denture-tooth' : undefined}
        opacity={closedGap ? 0 : undefined}
      />
      {!closedGap && <path d={crown.shade} className={cn('transition-opacity duration-fast ease-ds', shadeClass)} />}
      {work.fill === 'whole' && (
        <path
          d={crown.outline}
          data-work="fill"
          data-fill-surface="whole"
          data-material={work.fillMaterial.get('whole')}
          opacity={0.55}
          className={fillClassOf(work.fillMaterial.get('whole'))}
        />
      )}
      {fillSurfaces.length > 0 && (
        <g clipPath={`url(#${clipId})`}>
          {fillSurfaces.map((surface) => (
            <polygon
              key={surface}
              data-work="fill"
              data-fill-surface={surface}
              data-material={work.fillMaterial.get(surface)}
              points={zones[surface]}
              opacity={0.55}
              className={fillClassOf(work.fillMaterial.get(surface))}
            />
          ))}
        </g>
      )}
      {coloured.length > 0 && (
        <g clipPath={`url(#${clipId})`}>
          {coloured.map(([surface, sev]) => {
            const depth = depthForSurface(tooth.conditions, surface);
            return (
              <polygon
                key={surface}
                data-surface={surface}
                data-depth={depth || undefined}
                points={zones[surface]}
                opacity={depth ? undefined : 0.7}
                className={cn(sev === 'active' ? 'fill-danger' : 'fill-warning', depth ? DEPTH_FILL[depth] : undefined)}
              />
            );
          })}
        </g>
      )}
      {rings.length > 0 && (
        <g clipPath={`url(#${clipId})`}>
          {rings.map(({ surface, severity }) =>
            surface === 'whole' ? (
              <path key={surface} d={crown.outline} data-detail="secondary" data-ring-surface="whole" transform={innerRingTransform(crown)} className={cn('fill-none', severityStroke(severity))} strokeWidth={2.5} />
            ) : zones[surface] ? (
              <polygon key={surface} data-detail="secondary" data-ring-surface={surface} points={zones[surface]} className={cn('fill-none', severityStroke(severity))} strokeWidth={2.5} strokeLinejoin="round" />
            ) : null,
          )}
        </g>
      )}
      {!closedGap && (
        <>
          <path
            d={crown.outline}
            className={cn('fill-none transition-colors duration-fast ease-ds', lineClass)}
            strokeWidth={selected ? 3 : 2}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dashed ? '6 5' : undefined}
          />
          {crown.highlights.map((d) => (
            <path key={d} d={d} className={cn('fill-none transition-colors duration-fast ease-ds', lineClass)} strokeWidth={selected ? 1.75 : 1.25} strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </>
      )}
      {work.ring && (
        <path
          d={crown.outline}
          data-work="ring"
          data-material={work.ringMaterial ?? undefined}
          transform={ringTransform(crown)}
          className={cn('fill-none', work.ringMaterial ? MATERIAL_STROKE[work.ringMaterial] : 'stroke-accent')}
          strokeWidth={2}
        />
      )}
      {underCrown && (
        <path d={crown.outline} data-detail="under_crown" transform={marginTransform(crown)} className={cn('fill-none', severityStroke(underCrown))} strokeWidth={3.5} strokeLinejoin="round" />
      )}
      {/* 021 US6 (MVP v1.16 drawing additions): failed restorations — a broken line at the crown margin, a broken edge on the
          defective surfaces, a gap mark beside an open contact. */}
      {failed.leakage && (
        <path
          d={crown.outline}
          data-detail="leakage"
          transform={marginTransform(crown)}
          className={cn('fill-none', severityStroke(failed.leakage))}
          strokeWidth={2.5}
          strokeDasharray="5 4"
          strokeLinejoin="round"
        />
      )}
      {failed.defects.length > 0 && (
        <g clipPath={`url(#${clipId})`}>
          {failed.defects.map(({ surface, severity: sev }) =>
            surface === 'whole' ? (
              <path key={surface} d={crown.outline} data-detail="filling_defect" data-defect-surface="whole" transform={innerRingTransform(crown)} className={cn('fill-none', severityStroke(sev))} strokeWidth={2.5} strokeDasharray="4 3" />
            ) : zones[surface] ? (
              <polygon key={surface} data-detail="filling_defect" data-defect-surface={surface} points={zones[surface]} className={cn('fill-none', severityStroke(sev))} strokeWidth={2.5} strokeDasharray="4 3" strokeLinejoin="round" />
            ) : null,
          )}
        </g>
      )}
      {failed.contacts.map(({ surface, severity: sev }) => (
        <g key={surface} data-detail="open_contact" data-contact-surface={surface} className={severityStroke(sev)}>
          {contactStrokes(crown, surface === 'M' ? 1 : -1).map((l) => (
            <line key={`${l.x1}-${l.y1}`} {...l} strokeWidth={2.5} strokeLinecap="round" />
          ))}
        </g>
      ))}
      {work.veneer && <path d={veneerArc(crown)} data-work="veneer" className="fill-none stroke-accent" strokeWidth={3} strokeLinecap="round" />}
      {work.prep && <path d={crown.outline} data-work="prep" transform={prepTransform(crown)} className="fill-surface-subtle stroke-accent" strokeWidth={2} strokeLinejoin="round" />}
      {work.pulp && <circle data-work="pulp" cx={crown.center.x} cy={crown.center.y} r={5} className="fill-surface stroke-accent" strokeWidth={2} />}
      {/* FR-044: a dressing is a root canal in progress (dashed, hatched); an incomplete root filling is half filled. */}
      {(work.endo === 'incomplete' || work.endo === 'dressing') && (
        <g data-work="pulp-partial" data-endo={work.endo}>
          <circle cx={crown.center.x} cy={crown.center.y} r={5} className="fill-surface stroke-accent" strokeWidth={2} strokeDasharray={work.endo === 'dressing' ? '2 1.5' : undefined} />
          {work.endo === 'incomplete' ? (
            <path d={`M ${crown.center.x - 5} ${crown.center.y} A 5 5 0 0 0 ${crown.center.x + 5} ${crown.center.y} Z`} className="fill-accent" />
          ) : (
            <line x1={crown.center.x - 3} y1={crown.center.y + 3} x2={crown.center.x + 3} y2={crown.center.y - 3} className="stroke-accent" strokeWidth={1.5} />
          )}
        </g>
      )}
      {work.abutment && <circle data-work="abutment" cx={crown.center.x} cy={crown.center.y} r={6} className="fill-text-secondary stroke-surface" strokeWidth={1.5} />}
      {work.locator && (
        <g data-work="locator">
          <circle cx={crown.center.x} cy={crown.center.y} r={6} className="fill-none stroke-text-secondary" strokeWidth={2} />
          <circle cx={crown.center.x} cy={crown.center.y} r={2.5} className="fill-text-secondary" />
        </g>
      )}
      {work.bar && (
        <line data-work="bar" {...line(pointOn(crown, -0.85 * crown.radius, 0), pointOn(crown, 0.85 * crown.radius, 0))} className="stroke-text-secondary" strokeWidth={5} strokeLinecap="round" />
      )}
      {missing &&
        !closedGap &&
        !socket &&
        crossFor(crown).map(([from, to]) => (
          <line key={`${from.x}-${from.y}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="stroke-text-secondary" strokeWidth={3} strokeLinecap="round" />
        ))}
      {socket && (
        <circle data-missing-detail="fresh_socket" cx={crown.center.x} cy={crown.center.y} r={round(crown.radius * 0.42)} className="fill-surface-subtle stroke-text-secondary" strokeWidth={2.5} />
      )}
      {closedGap && (
        <g data-missing-detail="closed_gap" className="fill-none stroke-text-secondary">
          {([1, -1] as const).map((side) => (
            <polyline key={side} points={chevron(crown, side)} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </g>
      )}
      {work.generic && (
        <circle data-marker="procedure" cx={crown.center.x} cy={crown.center.y} r={5.5} className="fill-primary stroke-surface" strokeWidth={2} />
      )}
      {showOrtho && orthoMarksOfTooth(tooth).length > 0 && <OrthoCrown tooth={tooth} crown={crown} />}

      {/* 011 US5 (contract odontogram-planned.md) — the planned layer, dashed primary over existing work. */}
      {planned.fill === 'whole' && (
        <path d={crown.outline} data-planned="fill" data-fill-surface="whole" className="fill-primary-light stroke-primary" strokeWidth={1.5} strokeDasharray="4 3" />
      )}
      {plannedFillSurfaces.length > 0 && (
        <g clipPath={`url(#${clipId})`}>
          {plannedFillSurfaces.map((surface) => (
            <polygon key={surface} data-planned="fill" data-fill-surface={surface} points={zones[surface]} className="fill-primary-light stroke-primary" strokeWidth={1.5} strokeDasharray="4 3" />
          ))}
        </g>
      )}
      {planned.ring && (
        <path d={crown.outline} data-planned="ring" transform={ringTransform(crown)} className="fill-none stroke-primary" strokeWidth={2} strokeDasharray="4 3" />
      )}
      {planned.pontic && (
        <path d={crown.outline} data-planned="pontic" className="fill-primary-light stroke-primary" strokeWidth={1.5} strokeDasharray="4 3" />
      )}
      {planned.veneer && <path d={veneerArc(crown)} data-planned="veneer" className="fill-none stroke-primary" strokeWidth={3} strokeLinecap="round" strokeDasharray="4 3" />}
      {planned.pulp && <circle data-planned="pulp" cx={crown.center.x} cy={crown.center.y} r={5} className="fill-surface stroke-primary" strokeWidth={2} strokeDasharray="3 2" />}
      {planned.extraction &&
        crossFor(crown).map(([from, to]) => (
          <line key={`planned-${from.x}-${from.y}`} data-planned="extraction" x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="stroke-primary" strokeWidth={2.5} strokeLinecap="round" strokeDasharray="4 3" />
        ))}
      {!unrecorded && docCount > 0 && <DocsGlyph crown={crown} />}
      {planned.marker && (
        <circle
          data-planned="marker"
          cx={pointOn(crown, crown.radius * 0.6, -crown.radius * 0.6).x}
          cy={pointOn(crown, crown.radius * 0.6, -crown.radius * 0.6).y}
          r={4}
          className="fill-surface stroke-primary"
          strokeWidth={1.5}
          strokeDasharray="2 2"
        />
      )}
    </g>
  );
}

/**
 * Occlusal-view odontogram modelled on react-odontogram's arch (MIT, see toothShapes.ts): four mirrored
 * quadrants of anatomical crowns, patient's right on the viewer's left, always `dir="ltr"` (spec R12).
 * Mixed dentition draws the deciduous teeth on an inner ring.
 */
export function Odontogram({
  teeth, selectedToothIds, onSelect, labelMode, view = 'existing', showPlanned = false, markedTeeth, compact = false, layers = DEFAULT_CHART_LAYERS, onClear,
}: OdontogramProps) {
  const { t } = useTranslation();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const selectedIds = new Set(selectedToothIds);
  const clipIdFor = (slot: number) => `odontogram-${uid}-crown-${slot}`;
  const showExisting = view !== 'planned';
  const drawPlanned = showPlanned && view !== 'existing';
  // 021 US7 (rule 22): the orthodontic markers are a display layer the user can hide.
  const showOrtho = layers.includes('ortho');
  // 021 US6: spanning work (dentures, bars) is drawn on every tooth it covers.
  const covering = useMemo(() => coveringWorkOf(teeth), [teeth]);

  const hasPermanent = teeth.some((tooth) => tooth.dentition === 'permanent');
  const height = hasPermanent ? ARCH_HEIGHT : CHILD_ARCH_HEIGHT;
  const placed = teeth
    .map((tooth) => {
      const { quadrant, slot } = placementOf(tooth.fdi);
      const crown = CROWN_BY_SLOT.get(slot);
      const inner = tooth.dentition === 'deciduous' && hasPermanent;
      return crown && (QUADRANTS as readonly number[]).includes(quadrant) ? { tooth, quadrant, crown, inner } : null;
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const renderRing = (inner: boolean) =>
    QUADRANTS.map((quadrant) => {
      const members = placed.filter((p) => p.inner === inner && p.quadrant === quadrant);
      if (members.length === 0) return null;
      return (
        <g key={quadrant} transform={quadrantTransform(quadrant, height)}>
          {members.map(({ tooth, crown }) => (
            <Crown
              key={tooth.id}
              tooth={tooth}
              crown={crown}
              clipId={clipIdFor(crown.slot)}
              label={toothLabel(tooth, labelMode)}
              selected={selectedIds.has(tooth.id)}
              onSelect={(additive, extra) => (extra ? onSelect(tooth, additive, extra) : onSelect(tooth, additive))}
              showExisting={showExisting}
              showPlanned={drawPlanned}
              docCount={markedTeeth?.get(tooth.tooth_number) ?? 0}
              covering={covering.get(tooth.tooth_number)}
              showOrtho={showOrtho}
              onClear={onClear}
            />
          ))}
        </g>
      );
    });

  const innerTeeth = placed.some((p) => p.inner);

  // Bridge connectors: neighbouring crowns touch, so a bar under them would be hidden — draw a short bar
  // across the contact point instead (the middle half of the segment between the two crown centres).
  const centreOf = new Map(
    placed.map(({ tooth, quadrant, crown, inner }) => {
      const centre = mirror(crown.center, quadrant, height);
      return [tooth.id, inner ? toInner(centre) : centre] as const;
    }),
  );
  const segmentOf = (a: { id: string; fdi: number }, b: { id: string; fdi: number }) => {
    const p = centreOf.get(a.id);
    const q = centreOf.get(b.id);
    if (!p || !q) return null;
    const at = (k: number): Point => ({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k });
    return { key: `${a.fdi}-${b.fdi}`, from: at(0.25), to: at(0.75) };
  };
  const connectors = showExisting
    ? bridgeConnectors(placed.map((p) => p.tooth)).flatMap(([a, b]) => {
        const seg = segmentOf(a, b);
        return seg ? [seg] : [];
      })
    : [];
  const plannedConnectors = drawPlanned
    ? plannedBridgeConnectors(placed.map((p) => p.tooth)).flatMap(([a, b]) => {
        const seg = segmentOf(a, b);
        return seg ? [{ ...seg, key: `planned-${seg.key}` }] : [];
      })
    : [];
  // 021 US6: the denture band and the bar run on across neighbouring covered teeth.
  const spans = showExisting ? spanConnectors(placed.map((p) => p.tooth), covering) : { denture: [], bar: [] };
  const spanSegments = (pairs: [Tooth, Tooth][], prefix: string) =>
    pairs.flatMap(([a, b]) => {
      const seg = segmentOf(a, b);
      return seg ? [{ ...seg, key: `${prefix}-${seg.key}` }] : [];
    });
  const dentureConnectors = spanSegments(spans.denture, 'denture');
  const barConnectors = spanSegments(spans.bar, 'bar');
  const legend = useMemo(() => workLegendOf(teeth), [teeth]);

  // 021 US8 (FR-050): the arch switch hands one jaw only — the drawing crops to that half of the arch.
  const upperShown = placed.some((p) => p.quadrant <= 2);
  const lowerShown = placed.some((p) => p.quadrant >= 3);
  const top = upperShown || !lowerShown ? -PAD_Y : height / 2 - PAD_Y;
  const bottom = lowerShown || !upperShown ? height + PAD_Y : height / 2 + PAD_Y;

  return (
    <div dir="ltr" className="flex w-full flex-col items-center gap-ds-3" data-testid="odontogram">
      <svg
        viewBox={`${-PAD_X} ${top} ${ARCH_WIDTH + PAD_X * 2} ${bottom - top}`}
        className="h-auto w-full max-w-sm select-none"
        role="group"
        aria-label={t('dental.section_title')}
      >
        <defs>
          {CROWNS.map((crown) => (
            <clipPath key={crown.slot} id={clipIdFor(crown.slot)}>
              <path d={crown.outline} />
            </clipPath>
          ))}
        </defs>

        <text x={6} y={height / 2} dominantBaseline="central" fontSize={13} className="fill-text-faint">
          {t('dental.patient_right')}
        </text>
        <text x={ARCH_WIDTH - 6} y={height / 2} textAnchor="end" dominantBaseline="central" fontSize={13} className="fill-text-faint">
          {t('dental.patient_left')}
        </text>

        {renderRing(false)}
        {innerTeeth && <g transform={INNER_TRANSFORM}>{renderRing(true)}</g>}
        {dentureConnectors.map(({ key, from, to }) => (
          <line
            key={key}
            data-denture-connector={key}
            x1={round(from.x)}
            y1={round(from.y)}
            x2={round(to.x)}
            y2={round(to.y)}
            className="pointer-events-none stroke-accent"
            strokeOpacity={0.6}
            strokeWidth={6}
            strokeDasharray="5 3"
          />
        ))}
        {barConnectors.map(({ key, from, to }) => (
          <line
            key={key}
            data-bar-connector={key}
            x1={round(from.x)}
            y1={round(from.y)}
            x2={round(to.x)}
            y2={round(to.y)}
            className="pointer-events-none stroke-text-secondary"
            strokeWidth={5}
            strokeLinecap="round"
          />
        ))}
        {connectors.map(({ key, from, to }) => (
          <line
            key={key}
            data-connector={key}
            x1={round(from.x)}
            y1={round(from.y)}
            x2={round(to.x)}
            y2={round(to.y)}
            className="pointer-events-none stroke-accent"
            strokeWidth={5}
            strokeLinecap="round"
          />
        ))}
        {plannedConnectors.map(({ key, from, to }) => (
          <line
            key={key}
            data-planned-connector={key}
            x1={round(from.x)}
            y1={round(from.y)}
            x2={round(to.x)}
            y2={round(to.y)}
            className="pointer-events-none stroke-primary"
            strokeWidth={4}
            strokeLinecap="round"
            strokeDasharray="4 3"
          />
        ))}

        {placed.map(({ tooth, quadrant, crown, inner }) => {
          const anchor = inner ? toInner(mirror(crown.innerLabel, quadrant, height)) : mirror(crown.label, quadrant, height);
          const selected = selectedIds.has(tooth.id);
          const mobility = mobilityMarkOf(tooth);
          return (
            <g key={`label-${tooth.id}`}>
              <text
                x={round(anchor.x)}
                y={round(anchor.y)}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={inner ? (labelMode === 'palmer' ? 10 : 12) : 15}
                aria-hidden="true"
                className={cn('pointer-events-none', selected ? 'fill-primary font-semibold' : 'fill-text-secondary')}
              >
                {toothLabel(tooth, labelMode)}
              </text>
              {/* 021 US7: the latest mobility, a small mark at the label's upper corner. */}
              {mobility && <MobilityMark x={round(anchor.x + (inner ? 10 : 13))} y={round(anchor.y - (inner ? 7 : 9))} value={mobility} toothNumber={tooth.tooth_number} />}
            </g>
          );
        })}
      </svg>
      {!compact && (
        <ChartLegend
          style="basic"
          showPlanned={showPlanned}
          showDocs={placed.some((p) => (markedTeeth?.get(p.tooth.tooth_number) ?? 0) > 0)}
          details={detailMarksOf(placed.map((p) => p.tooth))}
          work={legend.marks}
          materials={legend.materials}
          ortho={showOrtho ? orthoMarksOf(placed.map((p) => p.tooth)) : undefined}
        />
      )}
    </div>
  );
}

export default Odontogram;
