import { useId, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tooth } from '../../api/dental';
import { cn } from '../ui';
import { toothLabel, type LabelMode, type ToothSurface } from './teeth';
import { ARCH_HEIGHT, ARCH_WIDTH, CROWNS, type CrownShape, type Point } from './toothShapes';
import { CROWN_BY_SLOT, ZONES, placementOf, pointOn, round, severityForSurface, toothSeverity, type Severity } from './geometry';
import { bridgeConnectors, plannedBridgeConnectors, plannedWorkOf, workOf } from './work';

export type { LabelMode };

/** 011 US5 (contract odontogram-planned.md) — existing work, planned work, or both. */
export type WorkView = 'existing' | 'planned' | 'both';

export interface OdontogramProps {
  teeth: Tooth[];
  /** Every selected tooth is drawn as selected (FR-028). */
  selectedToothIds: readonly string[];
  /** `additive` is true when Ctrl/Cmd was held — toggle the tooth instead of replacing the selection. */
  onSelect: (tooth: Tooth, additive: boolean) => void;
  labelMode: LabelMode;
  /** 011 US5 — which work layer(s) to draw; default keeps 010 callers/tests unchanged. */
  view?: WorkView;
  /** 011 US5 — draws the planned layer (gated by the caller on `can('treatment_plans','read')`) and its legend entry. */
  showPlanned?: boolean;
  /** 015 R17 (S012-12): tooth number -> live X-rays/photos; a marked tooth gets a documents glyph and a tooltip line. */
  markedTeeth?: ReadonlyMap<number, number>;
}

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
const ringTransform = (crown: CrownShape) =>
  `translate(${crown.center.x} ${crown.center.y}) scale(1.14) translate(${-crown.center.x} ${-crown.center.y})`;
const veneerArc = (crown: CrownShape) => {
  const r = crown.radius;
  const from = pointOn(crown, -0.7 * r, 0.95 * r);
  const control = pointOn(crown, 0, 1.2 * r);
  const to = pointOn(crown, 0.7 * r, 0.95 * r);
  return `M ${from.x} ${from.y} Q ${control.x} ${control.y} ${to.x} ${to.y}`;
};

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
  onSelect: (additive: boolean) => void;
  showExisting: boolean;
  showPlanned: boolean;
  docCount: number;
}

const NO_WORK = workOf({ status: 'present', procedures: [] });
const NO_PLANNED = plannedWorkOf({ status: 'present', planned: [] });

/** One tooth: react-odontogram's crown (fill, shading, outline, highlight lines) plus our status and surface layers. */
function Crown({ tooth, crown, clipId, label, selected, onSelect, showExisting, showPlanned, docCount }: CrownProps) {
  const { t } = useTranslation();
  const statusLabel = t(`dental.tooth_status.${tooth.status}`);
  const severity = toothSeverity(tooth.conditions);
  const work = showExisting ? workOf(tooth) : NO_WORK;
  const planned = showPlanned ? plannedWorkOf(tooth) : NO_PLANNED;
  // A pontic stands in for the missing tooth: drawn solid, without the missing cross (contract odontogram-work.md).
  const missing = tooth.status === 'missing' && !work.pontic;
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

  const openConditions = tooth.conditions
    .filter((c) => c.status !== 'treated')
    .map((c) => `${t(`dental.condition_type.${c.condition}`)}${c.surfaces.length ? ` (${c.surfaces.join(', ')})` : ''}`);
  const workLabels = work.kinds.map((kind) => t(`dental.procedure_kind.${kind}`));
  const plannedLabels = planned.kinds.length > 0 ? [t('dental.planned.tooltip', { kinds: planned.kinds.map((kind) => t(`dental.procedure_kind.${kind}`)).join(', ') })] : [];
  const tooltip = [t('dental.tooth_panel.title', { label }), statusLabel, ...openConditions, ...workLabels, ...plannedLabels, ...(docCount > 0 ? [t('dental.docs_count', { count: docCount })] : [])].join(' · ');

  const handleKey = (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(e.ctrlKey || e.metaKey);
    }
  };
  const handleClick = (e: MouseEvent<SVGGElement>) => onSelect(e.ctrlKey || e.metaKey);

  return (
    <g
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={t('dental.tooth_aria', { label, status: statusLabel })}
      data-tooth-number={tooth.tooth_number}
      className={cn(
        'group cursor-pointer outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        missing ? 'opacity-40' : dashed ? 'opacity-70' : '',
      )}
      onClick={handleClick}
      onKeyDown={handleKey}
    >
      <title>{tooltip}</title>
      <path d={crown.outline} className={work.pontic ? 'fill-accent-soft' : 'fill-surface'} data-work={work.pontic ? 'pontic' : undefined} />
      <path d={crown.shade} className={cn('transition-opacity duration-fast ease-ds', shadeClass)} />
      {work.fill === 'whole' && <path d={crown.outline} data-work="fill" data-fill-surface="whole" opacity={0.55} className="fill-accent" />}
      {fillSurfaces.length > 0 && (
        <g clipPath={`url(#${clipId})`}>
          {fillSurfaces.map((surface) => (
            <polygon key={surface} data-work="fill" data-fill-surface={surface} points={zones[surface]} opacity={0.55} className="fill-accent" />
          ))}
        </g>
      )}
      {coloured.length > 0 && (
        <g clipPath={`url(#${clipId})`}>
          {coloured.map(([surface, sev]) => (
            <polygon key={surface} data-surface={surface} points={zones[surface]} opacity={0.7} className={sev === 'active' ? 'fill-danger' : 'fill-warning'} />
          ))}
        </g>
      )}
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
      {work.ring && <path d={crown.outline} data-work="ring" transform={ringTransform(crown)} className="fill-none stroke-accent" strokeWidth={2} />}
      {work.veneer && <path d={veneerArc(crown)} data-work="veneer" className="fill-none stroke-accent" strokeWidth={3} strokeLinecap="round" />}
      {work.pulp && <circle data-work="pulp" cx={crown.center.x} cy={crown.center.y} r={5} className="fill-surface stroke-accent" strokeWidth={2} />}
      {missing &&
        crossFor(crown).map(([from, to]) => (
          <line key={`${from.x}-${from.y}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="stroke-text-secondary" strokeWidth={3} strokeLinecap="round" />
        ))}
      {work.generic && (
        <circle data-marker="procedure" cx={crown.center.x} cy={crown.center.y} r={5.5} className="fill-primary stroke-surface" strokeWidth={2} />
      )}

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
      {docCount > 0 && <DocsGlyph crown={crown} />}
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

function Legend({ showPlanned, showDocs }: { showPlanned: boolean; showDocs: boolean }) {
  const { t } = useTranslation();
  const items = [
    { key: 'active', swatch: 'h-3 w-3 rounded-sm bg-danger', label: t('dental.condition_status.active') },
    { key: 'monitoring', swatch: 'h-3 w-3 rounded-sm bg-warning', label: t('dental.condition_status.monitoring') },
    { key: 'procedure', swatch: 'h-3 w-3 rounded-full bg-primary', label: t('dental.legend.procedure') },
    { key: 'implant', swatch: 'h-3 w-3 rounded-sm border border-info bg-info-bg', label: t('dental.tooth_status.implant') },
    { key: 'missing', swatch: 'h-3 w-3 rounded-sm border border-dashed border-text-faint opacity-60', label: t('dental.tooth_status.missing') },
    { key: 'dashed', swatch: 'h-3 w-3 rounded-sm border-2 border-dashed border-text-faint', label: `${t('dental.tooth_status.impacted')} / ${t('dental.tooth_status.unerupted')}` },
    // Existing work (010 amendment B, contract odontogram-work.md).
    { key: 'restoration', swatch: 'h-3 w-3 rounded-sm bg-accent opacity-60', label: t('dental.legend.restoration') },
    { key: 'crown', swatch: 'h-3 w-3 rounded-full border-2 border-accent', label: t('dental.legend.crown') },
    { key: 'veneer', swatch: 'h-3 w-3 rounded-t-full border-t-2 border-accent', label: t('dental.legend.veneer') },
    { key: 'pulp', swatch: 'h-2 w-2 rounded-full border-2 border-accent', label: t('dental.legend.pulp') },
    { key: 'pontic', swatch: 'h-3 w-3 rounded-sm border border-accent bg-accent-soft', label: t('dental.legend.pontic') },
    { key: 'bridge', swatch: 'h-1 w-4 rounded-full bg-accent', label: t('dental.legend.bridge') },
    // 011 US5 — the planned layer (contract odontogram-planned.md), shown only when the caller draws it.
    ...(showDocs ? [{ key: 'docs', swatch: 'h-3 w-2 rounded-sm border border-info bg-surface', label: t('dental.legend_docs') }] : []),
    ...(showPlanned ? [{ key: 'planned', swatch: 'h-3 w-3 rounded-sm border-2 border-dashed border-primary bg-primary-light', label: t('dental.legend.planned') }] : []),
  ];
  return (
    <ul className="flex flex-wrap justify-center gap-x-ds-4 gap-y-ds-1 text-sm text-text-secondary" aria-label={t('dental.legend.title')}>
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-ds-1" data-legend={item.key}>
          <span aria-hidden="true" className={cn('inline-block shrink-0', item.swatch)} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * Occlusal-view odontogram modelled on react-odontogram's arch (MIT, see toothShapes.ts): four mirrored
 * quadrants of anatomical crowns, patient's right on the viewer's left, always `dir="ltr"` (spec R12).
 * Mixed dentition draws the deciduous teeth on an inner ring.
 */
export function Odontogram({ teeth, selectedToothIds, onSelect, labelMode, view = 'existing', showPlanned = false, markedTeeth }: OdontogramProps) {
  const { t } = useTranslation();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const selectedIds = new Set(selectedToothIds);
  const clipIdFor = (slot: number) => `odontogram-${uid}-crown-${slot}`;
  const showExisting = view !== 'planned';
  const drawPlanned = showPlanned && view !== 'existing';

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
              onSelect={(additive) => onSelect(tooth, additive)}
              showExisting={showExisting}
              showPlanned={drawPlanned}
              docCount={markedTeeth?.get(tooth.tooth_number) ?? 0}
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

  return (
    <div dir="ltr" className="flex w-full flex-col items-center gap-ds-3" data-testid="odontogram">
      <svg
        viewBox={`${-PAD_X} ${-PAD_Y} ${ARCH_WIDTH + PAD_X * 2} ${height + PAD_Y * 2}`}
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
          return (
            <text
              key={`label-${tooth.id}`}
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
          );
        })}
      </svg>
      <Legend showPlanned={showPlanned} showDocs={placed.some((p) => (markedTeeth?.get(p.tooth.tooth_number) ?? 0) > 0)} />
    </div>
  );
}

export default Odontogram;
