import { useId, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tooth } from '../../api/dental';
import { cn } from '../ui';
import type { ToothSurface } from './teeth';
import { ARCH_HEIGHT, ARCH_WIDTH, CROWNS, type CrownShape, type Point } from './toothShapes';

export type LabelMode = 'universal' | 'fdi';

export interface OdontogramProps {
  teeth: Tooth[];
  selectedToothId: string | null;
  onSelect: (tooth: Tooth) => void;
  labelMode: LabelMode;
}

type Severity = 'active' | 'monitoring';
const RANK: Record<Severity, number> = { active: 2, monitoring: 1 };

/** Most severe open (active/monitoring) condition covering a surface; an empty surface list means the whole tooth. */
const severityForSurface = (tooth: Tooth, surface: ToothSurface): Severity | null => {
  let best: Severity | null = null;
  for (const c of tooth.conditions) {
    if (c.status === 'treated') continue;
    if (c.surfaces.length > 0 && !c.surfaces.includes(surface)) continue;
    const severity = c.status as Severity;
    if (!best || RANK[severity] > RANK[best]) best = severity;
  }
  return best;
};

const toothSeverity = (tooth: Tooth): Severity | null =>
  tooth.conditions.reduce<Severity | null>((best, c) => {
    if (c.status === 'treated') return best;
    const severity = c.status as Severity;
    return !best || RANK[severity] > RANK[best] ? severity : best;
  }, null);

/** Stored numbers carry their FDI code: quadrant 1–4 (deciduous 5–8 map onto 1–4) and slot 1–8 from the midline. */
const placementOf = (tooth: Tooth) => {
  const q = Math.floor(tooth.fdi / 10);
  return { quadrant: q > 4 ? q - 4 : q, slot: tooth.fdi % 10 };
};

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
const round = (n: number) => Math.round(n * 10) / 10;

/** Surface zones in the crown's own frame (B outward, L inward, M toward the midline, D away, O/I centre),
 * clipped to the crown outline when drawn so they read as regions of the tooth. */
const zonesFor = (crown: CrownShape): Record<ToothSurface, string> => {
  const { center: c, outward: u, mesial: m, radius: r } = crown;
  const k = r * 0.4;
  const at = (along: number, out: number) => `${round(c.x + m.x * along + u.x * out)},${round(c.y + m.y * along + u.y * out)}`;
  const centre = [at(-k, -k), at(k, -k), at(k, k), at(-k, k)].join(' ');
  return {
    B: [at(-r, r), at(r, r), at(k, k), at(-k, k)].join(' '),
    L: [at(-r, -r), at(r, -r), at(k, -k), at(-k, -k)].join(' '),
    M: [at(r, -r), at(r, r), at(k, k), at(k, -k)].join(' '),
    D: [at(-r, -r), at(-r, r), at(-k, k), at(-k, -k)].join(' '),
    O: centre,
    I: centre,
  };
};
const ZONES = new Map(CROWNS.map((crown) => [crown.slot, zonesFor(crown)]));
const CROWN_BY_SLOT = new Map(CROWNS.map((crown) => [crown.slot, crown]));

const crossFor = (crown: CrownShape) => {
  const { center: c, outward: u, mesial: m, radius: r } = crown;
  const d = r * 0.5;
  const at = (along: number, out: number): Point => ({ x: round(c.x + m.x * along + u.x * out), y: round(c.y + m.y * along + u.y * out) });
  return [
    [at(-d, -d), at(d, d)],
    [at(-d, d), at(d, -d)],
  ];
};

interface CrownProps {
  tooth: Tooth;
  crown: CrownShape;
  clipId: string;
  label: string;
  selected: boolean;
  onSelect: () => void;
}

/** One tooth: react-odontogram's crown (fill, shading, outline, highlight lines) plus our status and surface layers. */
function Crown({ tooth, crown, clipId, label, selected, onSelect }: CrownProps) {
  const { t } = useTranslation();
  const statusLabel = t(`dental.tooth_status.${tooth.status}`);
  const severity = toothSeverity(tooth);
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
        .map((surface) => [surface, severityForSurface(tooth, surface)] as const)
        .filter((entry): entry is readonly [ToothSurface, Severity] => entry[1] !== null);

  const openConditions = tooth.conditions
    .filter((c) => c.status !== 'treated')
    .map((c) => `${t(`dental.condition_type.${c.condition}`)}${c.surfaces.length ? ` (${c.surfaces.join(', ')})` : ''}`);
  const tooltip = [t('dental.tooth_panel.title', { label }), statusLabel, ...openConditions].join(' · ');

  const handleKey = (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect();
    }
  };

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
      onClick={onSelect}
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
export function Odontogram({ teeth, selectedToothId, onSelect, labelMode }: OdontogramProps) {
  const { t } = useTranslation();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const clipIdFor = (slot: number) => `odontogram-${uid}-crown-${slot}`;

  const hasPermanent = teeth.some((tooth) => tooth.dentition === 'permanent');
  const height = hasPermanent ? ARCH_HEIGHT : CHILD_ARCH_HEIGHT;
  const placed = teeth
    .map((tooth) => {
      const { quadrant, slot } = placementOf(tooth);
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
              label={labelMode === 'universal' ? tooth.universal_label : String(tooth.fdi)}
              selected={tooth.id === selectedToothId}
              onSelect={() => onSelect(tooth)}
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
          const selected = tooth.id === selectedToothId;
          return (
            <text
              key={`label-${tooth.id}`}
              x={round(anchor.x)}
              y={round(anchor.y)}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={inner ? 12 : 15}
              aria-hidden="true"
              className={cn('pointer-events-none', selected ? 'fill-primary font-semibold' : 'fill-text-secondary')}
            >
              {labelMode === 'universal' ? tooth.universal_label : String(tooth.fdi)}
            </text>
          );
        })}
      </svg>
      <Legend />
    </div>
  );
}

export default Odontogram;
