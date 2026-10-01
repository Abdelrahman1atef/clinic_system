import { useTranslation } from 'react-i18next';
import type { PerioExamDetail, PerioTooth } from '../../api/perio';
import { PERMANENT_TEETH, toothLabel, type LabelMode } from '../dental/teeth';
import { SIDE_TEMPLATES, SIDE_TEMPLATE_OF } from '../dental/anatomical/toothSideShapes';
import { cn } from '../ui';
import { ARCH_TEETH, TYPICAL_LENGTH_MM, screenSites, type Arch } from './layout';
import { furcationEntrances, type FurcationEntrance, type PerioSide } from './metrics';

/**
 * Spec §10 (v1.12) and 019 research R7: the periodontal graph. Four rows (upper buccal, upper palatal, lower lingual,
 * lower buccal) of 16 columns on 016's side-view tooth artwork, scaled so that a millimetre of probing is the same
 * length on every tooth. Per tooth and side: the CEJ, the gingival-margin line (recession positive, toward the root)
 * and the pocket line (the margin plus the probing depth, apically), with the area between them tinted where the
 * depth is 5 mm or more, bleeding and pus dots, furcation glyphs and the mobility grade.
 */

const PX_PER_MM = 4;
const COL_W = 60;
const ROW_H = 130;
const ROW_GAP = 14;
const LABEL_H = 30;
const PAD_X = 8;
const DEEP_MM = 5;
const UPPER_CEJ_Y = 84;
const LOWER_CEJ_Y = 46;

interface GraphRow {
  id: string;
  arch: Arch;
  side: PerioSide;
}

const GRAPH_ROWS: GraphRow[] = [
  { id: 'upper-buccal', arch: 'upper', side: 'buccal' },
  { id: 'upper-palatal', arch: 'upper', side: 'lingual' },
  { id: 'lower-lingual', arch: 'lower', side: 'lingual' },
  { id: 'lower-buccal', arch: 'lower', side: 'buccal' },
];

const SIDE_ENTRANCES: Record<PerioSide, FurcationEntrance[]> = { buccal: ['b', 'm', 'd'], lingual: ['l'] };

const clamp = (y: number) => Math.max(3, Math.min(ROW_H - 3, y));

interface PerioGraphProps {
  exam: PerioExamDetail;
  labelMode: LabelMode;
}

export function PerioGraph({ exam, labelMode }: PerioGraphProps) {
  const { t } = useTranslation();
  const byNumber = new Map<number, PerioTooth>(exam.teeth.map((tooth) => [tooth.tooth_number, tooth]));

  const rowTop = (index: number) => LABEL_H + index * (ROW_H + ROW_GAP);
  const height = LABEL_H * 2 + 4 * ROW_H + 3 * ROW_GAP;
  const width = PAD_X * 2 + 16 * COL_W;

  const renderTooth = (row: GraphRow, rowIndex: number, number: number, column: number) => {
    const info = PERMANENT_TEETH[number - 1];
    const tooth = byNumber.get(number);
    if (!tooth) return null;
    const template = SIDE_TEMPLATE_OF[info.fdi];
    const art = SIDE_TEMPLATES[template].permanent;
    const upper = row.arch === 'upper';
    const lingual = row.side === 'lingual';
    const cx = PAD_X + column * COL_W + COL_W / 2;
    const cejY = upper ? UPPER_CEJ_Y : LOWER_CEJ_Y;
    // Apical = toward the root: up on the upper rows, down on the lower rows.
    const apical = upper ? -1 : 1;
    const scale = (PX_PER_MM * TYPICAL_LENGTH_MM[template]) / art.height;
    const sx = (column < 8 ? 1 : -1) * art.mesialSign * (lingual ? -1 : 1) * scale;
    const sy = (upper ? 1 : -1) * scale;
    const spread = COL_W * 0.28;
    const codes = screenSites(column, row.side);
    const xs = [cx - spread, cx, cx + spread];

    const points = codes.map((code, i) => {
      const site = tooth.sites[code];
      if (!site || site.probing_depth == null) return { code, x: xs[i], site, gm: null as number | null, pocket: null as number | null };
      const gm = clamp(cejY + apical * (site.gingival_margin ?? 0) * PX_PER_MM);
      return { code, x: xs[i], site, gm, pocket: clamp(gm + apical * site.probing_depth * PX_PER_MM) };
    });
    const measured = points.filter((p) => p.gm != null);
    const line = (pick: 'gm' | 'pocket') => measured.map((p) => `${p.x},${p[pick]}`).join(' ');

    return (
      <g
        key={`${row.id}-${number}`}
        data-tooth={number}
        data-column={column}
        data-skipped={tooth.skipped || undefined}
        className={cn(tooth.skipped && 'opacity-30')}
        transform={`translate(0 ${rowTop(rowIndex)})`}
      >
        <g transform={`translate(${cx} ${cejY}) scale(${sx} ${sy}) translate(${-art.width / 2} ${-art.cejY})`}>
          <path d={art.outline} className="fill-surface stroke-text-faint" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        </g>
        <line data-line="cej" x1={xs[0] - 8} x2={xs[2] + 8} y1={cejY} y2={cejY} className="stroke-info" strokeWidth={1} strokeDasharray="3 2" />
        {measured.map((p) =>
          p.site && (p.site.probing_depth ?? 0) >= DEEP_MM ? (
            <rect
              key={`deep-${p.code}`}
              data-deep-site={p.code}
              x={p.x - spread / 2}
              width={spread}
              y={Math.min(p.gm as number, p.pocket as number)}
              height={Math.abs((p.gm as number) - (p.pocket as number))}
              className="fill-danger opacity-40"
            />
          ) : null
        )}
        {measured.length >= 2 && <polyline data-line="gm" points={line('gm')} fill="none" className="stroke-success" strokeWidth={1.5} />}
        {measured.length >= 2 && <polyline data-line="pocket" points={line('pocket')} fill="none" className="stroke-danger" strokeWidth={1.5} />}
        {measured.map((p) => (
          <g key={`dots-${p.code}`}>
            {p.site?.bleeding && <circle data-bop={p.code} cx={p.x - 3} cy={(p.gm as number) + apical * -4} r={2.5} className="fill-danger" />}
            {p.site?.suppuration && <circle data-sup={p.code} cx={p.x + 3} cy={(p.gm as number) + apical * -4} r={2.5} className="fill-warning" />}
          </g>
        ))}
        {furcationEntrances(number)
          .filter((entrance) => SIDE_ENTRANCES[row.side].includes(entrance) && (tooth.furcation[entrance] ?? 0) >= 1)
          .map((entrance) => {
            // Mesial glyphs sit toward the midline, distal ones away from it.
            const towardMidline = column < 8 ? 1 : -1;
            const gx = entrance === 'm' ? cx + towardMidline * spread * 1.1 : entrance === 'd' ? cx - towardMidline * spread * 1.1 : cx;
            const gy = cejY + apical * 14;
            return (
              <g key={`f-${entrance}`} data-furcation={entrance} transform={`translate(${gx} ${gy})`}>
                <path d="M0,-5 L5,4 L-5,4 Z" className="fill-warning-bg stroke-warning" strokeWidth={1} />
                <text y={3.5} textAnchor="middle" className="fill-text text-[7px] font-semibold">{tooth.furcation[entrance]}</text>
              </g>
            );
          })}
      </g>
    );
  };

  return (
    <div className="space-y-ds-3">
      <div dir="ltr" data-testid="perio-graph" className="overflow-x-auto">
        <svg role="img" aria-label={t('perio.exam.graph')} viewBox={`0 0 ${width} ${height}`} style={{ minWidth: `${width}px` }} className="w-full">
          {(['upper', 'lower'] as Arch[]).map((arch) => (
            <g key={`labels-${arch}`}>
              {ARCH_TEETH[arch].map((number, column) => {
                const tooth = byNumber.get(number);
                const y = arch === 'upper' ? 14 : height - 16;
                const x = PAD_X + column * COL_W + COL_W / 2;
                return (
                  <g key={number} className={cn(tooth?.skipped && 'opacity-30')}>
                    <text x={x} y={y} textAnchor="middle" className="fill-text text-[11px] font-semibold">
                      {toothLabel(PERMANENT_TEETH[number - 1], labelMode)}
                    </text>
                    {(tooth?.mobility ?? 0) >= 1 && (
                      <text data-mobility={tooth?.mobility ?? undefined} x={x} y={arch === 'upper' ? 26 : height - 4} textAnchor="middle" className="fill-warning-text text-[10px] font-semibold">
                        {`M${tooth?.mobility}`}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          ))}
          {GRAPH_ROWS.map((row, rowIndex) => (
            <g key={row.id} data-graph-row={row.id}>
              {ARCH_TEETH[row.arch].map((number, column) => renderTooth(row, rowIndex, number, column))}
            </g>
          ))}
        </svg>
      </div>
      <ul className="flex flex-wrap gap-x-ds-5 gap-y-ds-2 text-sm text-text-secondary" aria-label={t('perio.exam.graph')}>
        <LegendItem swatch="border-t border-dashed border-info" label={t('perio.legend.cej')} />
        <LegendItem swatch="h-[2px] bg-success" label={t('perio.legend.gm')} />
        <LegendItem swatch="h-[2px] bg-danger" label={t('perio.legend.pocket')} />
        <LegendItem swatch="h-3 bg-danger opacity-40" label={t('perio.legend.deep')} />
        <LegendItem swatch="h-2 w-2 rounded-full bg-danger" label={t('perio.legend.bop')} />
        <LegendItem swatch="h-2 w-2 rounded-full bg-warning" label={t('perio.legend.sup')} />
        <LegendItem swatch="h-3 w-3 border border-warning bg-warning-bg" label={t('perio.legend.furcation')} />
        <li className="flex items-center gap-ds-2"><span className="font-semibold text-warning-text">M1</span>{t('perio.legend.mobility')}</li>
      </ul>
    </div>
  );
}

const LegendItem = ({ swatch, label }: { swatch: string; label: string }) => (
  <li className="flex items-center gap-ds-2">
    <span aria-hidden="true" className={cn('inline-block w-4', swatch)} />
    {label}
  </li>
);

export default PerioGraph;
