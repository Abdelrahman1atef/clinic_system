import { useTranslation } from 'react-i18next';
import type { Tooth, ToothStatus } from '../../api/dental';
import { PERMANENT_TEETH, DECIDUOUS_TEETH, type ToothSurface } from './teeth';
import { shapeForPosition } from './toothShapes';

export type LabelMode = 'universal' | 'fdi';

export interface OdontogramProps {
  teeth: Tooth[];
  selectedToothId: string | null;
  onSelect: (tooth: Tooth) => void;
  labelMode: LabelMode;
}

const SURFACE_SEVERITY_RANK: Record<string, number> = { active: 2, monitoring: 1, treated: 0 };

/** Most severe *active-or-monitoring* condition covering a surface (empty surfaces list = whole tooth). */
const severityForSurface = (tooth: Tooth, surface: ToothSurface): 'active' | 'monitoring' | null => {
  let best: 'active' | 'monitoring' | null = null;
  let bestRank = -1;
  for (const c of tooth.conditions) {
    if (c.status === 'treated') continue;
    const covers = c.surfaces.length === 0 || c.surfaces.includes(surface);
    if (!covers) continue;
    const rank = SURFACE_SEVERITY_RANK[c.status] ?? 0;
    if (rank > bestRank) {
      bestRank = rank;
      best = c.status as 'active' | 'monitoring';
    }
  }
  return best;
};

const fillFor = (severity: 'active' | 'monitoring' | null) =>
  severity === 'active' ? 'fill-danger' : severity === 'monitoring' ? 'fill-warning' : 'fill-surface';

const STATUS_GLYPH: Partial<Record<ToothStatus, string>> = { missing: '×', implant: 'I', impacted: '◆', unerupted: '…' };

/** Anatomical tooth crown (adapted from react-odontogram, MIT — see toothShapes.ts), centred at the
 * origin and rotated to sit radially on the arch: B toward the crown tip (outward), L toward the root
 * (inward), M/D to the sides, O/I in the middle. The real crown outline clips the surface fills. */
function ToothGlyph({
  tooth, mirrored, selected, onSelect, rotation, positionFromMidline, isDeciduous,
}: {
  tooth: Tooth; mirrored: boolean; selected: boolean; onSelect: () => void; rotation: number; positionFromMidline: number; isDeciduous: boolean;
}) {
  const { t } = useTranslation();
  const s = 26; // half-size of the box the crown is fit into
  const hasCenter = tooth.valid_surfaces.includes('O') || tooth.valid_surfaces.includes('I');
  const centerSurface: ToothSurface | null = tooth.valid_surfaces.includes('O') ? 'O' : tooth.valid_surfaces.includes('I') ? 'I' : null;
  const mesialSide: ToothSurface = mirrored ? 'D' : 'M';
  const distalSide: ToothSurface = mirrored ? 'M' : 'D';
  const isMissing = tooth.status === 'missing';
  const glyph = STATUS_GLYPH[tooth.status];
  const label = tooth.universal_label;
  const statusLabel = t(`dental.tooth_status.${tooth.status}`);
  const inset = s * 0.32;

  const shape = shapeForPosition(positionFromMidline, isDeciduous);
  const scale = Math.min((s * 2) / shape.bbox.width, (s * 2.3) / shape.bbox.height);
  const cx = shape.bbox.x + shape.bbox.width / 2;
  const cy = shape.bbox.y + shape.bbox.height / 2;
  const shapeTransform = `translate(${-scale * cx}, ${-scale * cy}) scale(${scale})`;
  const clipId = `dental-tooth-clip-${tooth.id}`;

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect();
    }
  };

  return (
    <g
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={handleKey}
      aria-label={t('dental.tooth_aria', { label, status: statusLabel })}
      aria-pressed={selected}
      className="cursor-pointer outline-none focus-visible:opacity-80"
      data-tooth-number={tooth.tooth_number}
      transform={`rotate(${rotation})`}
    >
      <defs>
        <clipPath id={clipId}>
          <path d={shape.d} transform={shapeTransform} />
        </clipPath>
      </defs>
      <path
        d={shape.d}
        transform={shapeTransform}
        className={selected ? 'fill-primary-light stroke-primary' : 'fill-surface stroke-border'}
        strokeWidth={selected ? 2.25 : 1}
      />
      {!isMissing && (
        <g clipPath={`url(#${clipId})`}>
          <polygon points={`${-s},${-s} ${s},${-s} ${s - inset},${-s + inset} ${-s + inset},${-s + inset}`} className={`${fillFor(severityForSurface(tooth, 'B'))} stroke-border`} strokeWidth={0.5} />
          <polygon points={`${-s},${s} ${s},${s} ${s - inset},${s - inset} ${-s + inset},${s - inset}`} className={`${fillFor(severityForSurface(tooth, 'L'))} stroke-border`} strokeWidth={0.5} />
          <polygon points={`${-s},${-s} ${-s + inset},${-s + inset} ${-s + inset},${s - inset} ${-s},${s}`} className={`${fillFor(severityForSurface(tooth, mesialSide))} stroke-border`} strokeWidth={0.5} />
          <polygon points={`${s},${-s} ${s - inset},${-s + inset} ${s - inset},${s - inset} ${s},${s}`} className={`${fillFor(severityForSurface(tooth, distalSide))} stroke-border`} strokeWidth={0.5} />
          {hasCenter && centerSurface && (
            <rect x={-s + inset} y={-s + inset} width={(s - inset) * 2} height={(s - inset) * 2} className={fillFor(severityForSurface(tooth, centerSurface))} />
          )}
        </g>
      )}
      {isMissing && (
        <>
          <line x1={-s + 4} y1={-s + 4} x2={s - 4} y2={s - 4} className="stroke-text-secondary" strokeWidth={2} />
          <line x1={s - 4} y1={-s + 4} x2={-s + 4} y2={s - 4} className="stroke-text-secondary" strokeWidth={2} />
        </>
      )}
      {glyph && !isMissing && (
        <text textAnchor="middle" dominantBaseline="central" className="fill-text-secondary text-[11px] font-semibold" transform={`rotate(${-rotation})`}>{glyph}</text>
      )}
      {tooth.procedure_count > 0 && <circle cx={s - 6} cy={-s + 6} r={3.5} className="fill-primary" />}
    </g>
  );
}

interface Placement {
  x: number;
  y: number;
  /** Angle (deg) the glyph is rotated by, so its crown (B) points outward along the arch. */
  rotation: number;
  /** Unit vector pointing outward from the arch centreline — used to place the label past the crown. */
  ux: number;
  uy: number;
  mirrored: boolean;
}

/** Places `count` teeth along an elliptical arc so the chart reads as a dental arch rather than a flat
 * row: upper arch bows upward (crowns point down, toward the lower arch), lower arch bows downward
 * (crowns point up). `startDeg`→`endDeg` sweep left→right on screen. */
const arcPlacements = (count: number, cx: number, cy: number, rx: number, ry: number, startDeg: number, endDeg: number, crownRotationOffset: number): Placement[] =>
  Array.from({ length: count }, (_, i) => {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const deg = startDeg + t * (endDeg - startDeg);
    const rad = (deg * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    return { x: cx + rx * ux, y: cy + ry * uy, rotation: deg + crownRotationOffset, ux, uy, mirrored: t >= 0.5 };
  });

const CX = 320;
const CY_UPPER = 175;
const CY_LOWER = 275;
const RX = 250;
const RY = 100;
const VIEW_W = 640;
const VIEW_H = 440;
const LABEL_GAP = 40;

/** Spec R12: two arches, patient's right on the viewer's left; keyboard-accessible; always `dir="ltr"`. */
export function Odontogram({ teeth, selectedToothId, onSelect, labelMode }: OdontogramProps) {
  const byNumber = new Map(teeth.map((t) => [t.tooth_number, t]));
  const isAdultChart = teeth.some((t) => t.dentition === 'permanent') && !teeth.some((t) => t.dentition === 'deciduous');
  const info = isAdultChart ? PERMANENT_TEETH : teeth.some((t) => t.dentition === 'deciduous') && !teeth.some((t) => t.dentition === 'permanent') ? DECIDUOUS_TEETH : PERMANENT_TEETH;

  const upper = info.filter((i) => i.arch === 'upper').sort((a, b) => a.order - b.order);
  const lower = info.filter((i) => i.arch === 'lower').sort((a, b) => a.order - b.order);

  // Upper arch sweeps the top of the ellipse (∩, concave down — crowns point into the mouth cavity).
  const upperPlacements = arcPlacements(upper.length, CX, CY_UPPER, RX, RY, 200, 340, 90);
  // Lower arch sweeps the bottom of the ellipse (∪, concave up).
  const lowerPlacements = arcPlacements(lower.length, CX, CY_LOWER, RX, RY, 160, 20, -90);

  const renderArch = (row: typeof upper, placements: Placement[]) =>
    row.map((info2, idx) => {
      const tooth = byNumber.get(info2.number);
      if (!tooth) return null;
      const p = placements[idx];
      const label = labelMode === 'universal' ? tooth.universal_label : String(tooth.fdi);
      return (
        <g key={tooth.id}>
          <g transform={`translate(${p.x}, ${p.y})`}>
            <ToothGlyph
              tooth={tooth}
              mirrored={p.mirrored}
              selected={tooth.id === selectedToothId}
              onSelect={() => onSelect(tooth)}
              rotation={p.rotation}
              positionFromMidline={info2.positionFromMidline}
              isDeciduous={info2.dentition === 'deciduous'}
            />
          </g>
          <text x={p.x + p.ux * LABEL_GAP} y={p.y + p.uy * LABEL_GAP} textAnchor="middle" dominantBaseline="central" className="fill-text-secondary text-[11px] font-medium">
            {label}
          </text>
        </g>
      );
    });

  return (
    <div dir="ltr" className="flex justify-center overflow-x-auto py-ds-2" data-testid="odontogram">
      <svg width={VIEW_W} height={VIEW_H} viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} role="img" aria-hidden={false}>
        <line x1={CX} y1={CY_UPPER - RY * 0.15} x2={CX} y2={CY_LOWER + RY * 0.15} className="stroke-border" strokeDasharray="3 3" strokeWidth={1} />
        {renderArch(upper, upperPlacements)}
        {renderArch(lower, lowerPlacements)}
      </svg>
    </div>
  );
}

export default Odontogram;
