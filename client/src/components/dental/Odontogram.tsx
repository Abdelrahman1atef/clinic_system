import { useId, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tooth } from '../../api/dental';
import { cn } from '../ui';
import { toothLabel, type LabelMode, type ToothSurface } from './teeth';
import { ARCH_HEIGHT, ARCH_WIDTH, CROWNS, type CrownShape, type Point } from './toothShapes';
import { CROWN_BY_SLOT, ZONES, placementOf, pointOn, round, severityForSurface, toothSeverity, type Severity } from './geometry';

export type { LabelMode };

export interface OdontogramProps {
  teeth: Tooth[];
  /** Every selected tooth is drawn as selected (FR-028). */
  selectedToothIds: readonly string[];
  /** `additive` is true when Ctrl/Cmd was held — toggle the tooth instead of replacing the selection. */
  onSelect: (tooth: Tooth, additive: boolean) => void;
  labelMode: LabelMode;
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

interface CrownProps {
  tooth: Tooth;
  crown: CrownShape;
  clipId: string;
  label: string;
  selected: boolean;
  onSelect: (additive: boolean) => void;
}

/** One tooth: react-odontogram's crown (fill, shading, outline, highlight lines) plus our status and surface layers. */
function Crown({ tooth, crown, clipId, label, selected, onSelect }: CrownProps) {
  const { t } = useTranslation();
  const statusLabel = t(`dental.tooth_status.${tooth.status}`);
  const severity = toothSeverity(tooth.conditions);
  const missing = tooth.status === 'missing';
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
  const coloured = missing
    ? []
    : (tooth.valid_surfaces as ToothSurface[])
        .map((surface) => [surface, severityForSurface(tooth.conditions, surface)] as const)
        .filter((entry): entry is readonly [ToothSurface, Severity] => entry[1] !== null);

  const openConditions = tooth.conditions
    .filter((c) => c.status !== 'treated')
    .map((c) => `${t(`dental.condition_type.${c.condition}`)}${c.surfaces.length ? ` (${c.surfaces.join(', ')})` : ''}`);
  const tooltip = [t('dental.tooth_panel.title', { label }), statusLabel, ...openConditions].join(' · ');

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
      <path d={crown.outline} className="fill-surface" />
      <path d={crown.shade} className={cn('transition-opacity duration-fast ease-ds', shadeClass)} />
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
      {missing &&
        crossFor(crown).map(([from, to]) => (
          <line key={`${from.x}-${from.y}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="stroke-text-secondary" strokeWidth={3} strokeLinecap="round" />
        ))}
      {tooth.procedure_count > 0 && (
        <circle data-marker="procedure" cx={crown.center.x} cy={crown.center.y} r={5.5} className="fill-primary stroke-surface" strokeWidth={2} />
      )}
    </g>
  );
}

function Legend() {
  const { t } = useTranslation();
  const items = [
    { key: 'active', swatch: 'rounded-sm bg-danger', label: t('dental.condition_status.active') },
    { key: 'monitoring', swatch: 'rounded-sm bg-warning', label: t('dental.condition_status.monitoring') },
    { key: 'procedure', swatch: 'rounded-full bg-primary', label: t('dental.legend.procedure') },
    { key: 'implant', swatch: 'rounded-sm border border-info bg-info-bg', label: t('dental.tooth_status.implant') },
    { key: 'missing', swatch: 'rounded-sm border border-dashed border-text-faint opacity-60', label: t('dental.tooth_status.missing') },
    { key: 'dashed', swatch: 'rounded-sm border-2 border-dashed border-text-faint', label: `${t('dental.tooth_status.impacted')} / ${t('dental.tooth_status.unerupted')}` },
  ];
  return (
    <ul className="flex flex-wrap justify-center gap-x-ds-4 gap-y-ds-1 text-sm text-text-secondary" aria-label={t('dental.legend.title')}>
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-ds-1">
          <span aria-hidden="true" className={cn('inline-block h-3 w-3 shrink-0', item.swatch)} />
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
export function Odontogram({ teeth, selectedToothIds, onSelect, labelMode }: OdontogramProps) {
  const { t } = useTranslation();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const selectedIds = new Set(selectedToothIds);
  const clipIdFor = (slot: number) => `odontogram-${uid}-crown-${slot}`;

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
            />
          ))}
        </g>
      );
    });

  const innerTeeth = placed.some((p) => p.inner);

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
      <Legend />
    </div>
  );
}

export default Odontogram;
