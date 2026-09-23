import { useTranslation } from 'react-i18next';
import type { Tooth, ToothStatus } from '../../api/dental';
import { PERMANENT_TEETH, DECIDUOUS_TEETH, type ToothSurface } from './teeth';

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

/** Schematic (not anatomical) tooth: a square split into B (top), L (bottom), M/D (sides), O/I (centre). */
function ToothGlyph({ tooth, mirrored, selected, onSelect, labelMode }: { tooth: Tooth; mirrored: boolean; selected: boolean; onSelect: () => void; labelMode: LabelMode }) {
  const { t } = useTranslation();
  const size = 40;
  const hasCenter = tooth.valid_surfaces.includes('O') || tooth.valid_surfaces.includes('I');
  const centerSurface: ToothSurface | null = tooth.valid_surfaces.includes('O') ? 'O' : tooth.valid_surfaces.includes('I') ? 'I' : null;
  const mesialSide: ToothSurface = mirrored ? 'D' : 'M';
  const distalSide: ToothSurface = mirrored ? 'M' : 'D';
  const isMissing = tooth.status === 'missing';
  const glyph = STATUS_GLYPH[tooth.status];
  const label = labelMode === 'universal' ? tooth.universal_label : String(tooth.fdi);
  const statusLabel = t(`dental.tooth_status.${tooth.status}`);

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
    >
      <rect x={0} y={0} width={size} height={size} className={selected ? 'fill-primary-light stroke-primary' : 'stroke-border fill-none'} strokeWidth={selected ? 2 : 1} rx={3} />
      {!isMissing && (
        <>
          <polygon points={`0,0 ${size},0 ${size - 10},10 10,10`} className={`${fillFor(severityForSurface(tooth, 'B'))} stroke-border`} strokeWidth={0.5} />
          <polygon points={`0,${size} ${size},${size} ${size - 10},${size - 10} 10,${size - 10}`} className={`${fillFor(severityForSurface(tooth, 'L'))} stroke-border`} strokeWidth={0.5} />
          <polygon points={`0,0 10,10 10,${size - 10} 0,${size}`} className={`${fillFor(severityForSurface(tooth, mesialSide))} stroke-border`} strokeWidth={0.5} />
          <polygon points={`${size},0 ${size - 10},10 ${size - 10},${size - 10} ${size},${size}`} className={`${fillFor(severityForSurface(tooth, distalSide))} stroke-border`} strokeWidth={0.5} />
          {hasCenter && centerSurface && (
            <rect x={10} y={10} width={size - 20} height={size - 20} className={fillFor(severityForSurface(tooth, centerSurface))} />
          )}
        </>
      )}
      {isMissing && <line x1={2} y1={2} x2={size - 2} y2={size - 2} className="stroke-text-secondary" strokeWidth={2} />}
      {isMissing && <line x1={size - 2} y1={2} x2={2} y2={size - 2} className="stroke-text-secondary" strokeWidth={2} />}
      {glyph && tooth.status !== 'missing' && (
        <text x={size / 2} y={size / 2 + 4} textAnchor="middle" className="fill-text-secondary text-[10px] font-semibold">{glyph}</text>
      )}
      {tooth.procedure_count > 0 && <circle cx={size - 4} cy={4} r={3} className="fill-primary" />}
      <text x={size / 2} y={size + 12} textAnchor="middle" className="fill-text text-[10px]">{label}</text>
    </g>
  );
}

/** Spec R12: two arches, patient's right on the viewer's left; keyboard-accessible; always `dir="ltr"`. */
export function Odontogram({ teeth, selectedToothId, onSelect, labelMode }: OdontogramProps) {
  const byNumber = new Map(teeth.map((t) => [t.tooth_number, t]));
  const isAdultChart = teeth.some((t) => t.dentition === 'permanent') && !teeth.some((t) => t.dentition === 'deciduous');
  const info = isAdultChart ? PERMANENT_TEETH : teeth.some((t) => t.dentition === 'deciduous') && !teeth.some((t) => t.dentition === 'permanent') ? DECIDUOUS_TEETH : PERMANENT_TEETH;

  const upper = info.filter((i) => i.arch === 'upper').sort((a, b) => a.order - b.order);
  const lower = info.filter((i) => i.arch === 'lower').sort((a, b) => a.order - b.order);
  const midUpper = Math.floor(upper.length / 2);
  const midLower = Math.floor(lower.length / 2);

  const renderRow = (row: typeof upper, midIndex: number) => (
    <div className="flex gap-1">
      {row.map((info2, idx) => {
        const tooth = byNumber.get(info2.number);
        if (!tooth) return <div key={info2.number} style={{ width: 40 }} />;
        return (
          <svg key={tooth.id} width={40} height={56} viewBox="0 0 40 56">
            <ToothGlyph tooth={tooth} mirrored={idx >= midIndex} selected={tooth.id === selectedToothId} onSelect={() => onSelect(tooth)} labelMode={labelMode} />
          </svg>
        );
      })}
    </div>
  );

  return (
    <div dir="ltr" className="flex flex-col items-center gap-ds-4 overflow-x-auto py-ds-2" data-testid="odontogram">
      {renderRow(upper, midUpper)}
      {renderRow(lower, midLower)}
    </div>
  );
}

export default Odontogram;
