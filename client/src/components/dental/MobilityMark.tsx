/** 021 US7 (MVP v1.16 *drawing additions*, FR-046): the latest mobility 1–3, a small mark next to a tooth's label (both styles). */
export function MobilityMark({ x, y, value, toothNumber }: { x: number; y: number; value: 1 | 2 | 3; toothNumber: number }) {
  return (
    <g data-mobility-tooth={toothNumber} data-mobility={value} aria-hidden="true" className="pointer-events-none">
      <rect x={x - 5} y={y - 5.5} width={10} height={11} rx={2.5} className="fill-warning-bg stroke-warning" strokeWidth={1} />
      <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={8.5} className="fill-warning-text font-semibold">
        {value}
      </text>
    </g>
  );
}

export default MobilityMark;
