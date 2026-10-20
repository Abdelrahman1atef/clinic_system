import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cn } from '@clinic/ui';
import { ANCHORS, ARCH_VIEW, CENTRE_LINE, OUTLINE, VIEWS, archOutlines, archTeeth, toothPath, type Box, type Shape } from './anatomy';
import { reducedMotion, zoomViewBox } from '../motion';
import type { AnatomyRendererProps } from './AnatomyRenderer';

/**
 * 033 (LANDING §5 S3, §15; MVP v1.28 G29): the 2.5D renderer — layered SVG (halo, figure, skin overlay, regions, focus
 * ring), a gentle parallax on fine pointers, and a camera zoom between the body and the head (the same drawing) or a
 * cross-fade into the dental arch (its own drawing). Decorative for assistive technology: the explorer's button list is
 * the accessible path, so every shape here is `aria-hidden` and mirrors a button.
 */
const ARCH_TEETH = archTeeth();
const ARCH_LINES = archOutlines(ARCH_TEETH);

const renderShape = (shape: Shape, key: string, className: string) =>
  shape.kind === 'ellipse' ? (
    <ellipse key={key} className={className} cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} />
  ) : (
    <path key={key} className={className} d={shape.d} />
  );

const regionClass = (on: boolean) =>
  cn('cursor-pointer transition-[fill-opacity,stroke-opacity] duration-base', on ? 'fill-scene-region-active/60 stroke-scene-region-active' : 'fill-scene-region/20 stroke-scene-region/70');

export function SvgAnatomy({ depth, live, active, hover, skin, onHover, onSelect }: AnatomyRendererProps) {
  const svg = useRef<SVGSVGElement>(null);
  const shownBox = useRef<Box>(VIEWS.body);
  const [tilt, setTilt] = useState<[number, number]>([0, 0]);

  // Camera between body and head; the mouth depth swaps to the arch drawing (keeps the head box under it).
  useEffect(() => {
    if (depth === 'mouth') return;
    const target = VIEWS[depth];
    void zoomViewBox(svg.current, shownBox.current, target);
    shownBox.current = target;
  }, [depth]);

  const fine = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches && !reducedMotion();
  const onMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!fine) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setTilt([((event.clientX - rect.left) / rect.width - 0.5) * 2, ((event.clientY - rect.top) / rect.height - 0.5) * 2]);
  };
  const layer = (depthPx: number) => (fine ? { transform: `translate(${tilt[0] * depthPx}px, ${tilt[1] * depthPx}px)` } : undefined);

  if (depth === 'mouth') {
    const on = (key: string) => active === key || hover === key;
    const can = (key: string) => live.includes(key);
    return (
      <svg viewBox={ARCH_VIEW.join(' ')} className="anatomy-arch h-full w-full" aria-hidden="true">
        <path className={cn('fill-none stroke-scene-line/40', can('jaw') && 'cursor-pointer', on('jaw') && 'stroke-scene-region-active')} strokeWidth={3} strokeDasharray="4 6" d={ARCH_LINES.jaw} onPointerEnter={() => can('jaw') && onHover('jaw')} onPointerLeave={() => onHover(null)} onClick={() => can('jaw') && onSelect('jaw')} />
        {[ARCH_LINES.gumsUpper, ARCH_LINES.gumsLower].map((d) => (
          <path key={d.slice(0, 12)} className={cn('fill-none stroke-scene-region/50', can('gums') && 'cursor-pointer', on('gums') && 'stroke-scene-region-active/90')} strokeWidth={22} strokeLinecap="round" d={d} onPointerEnter={() => can('gums') && onHover('gums')} onPointerLeave={() => onHover(null)} onClick={() => can('gums') && onSelect('gums')} />
        ))}
        <g className={cn(can('teeth') && 'cursor-pointer')} onPointerEnter={() => can('teeth') && onHover('teeth')} onPointerLeave={() => onHover(null)} onClick={() => can('teeth') && onSelect('teeth')}>
          {ARCH_TEETH.map((tooth) => (
            <path key={tooth.n} className={cn('stroke-scene-line', on('teeth') ? 'fill-scene-glass-strong' : 'fill-scene-glass')} strokeWidth={1} transform={`rotate(${tooth.angle.toFixed(1)} ${tooth.cx.toFixed(1)} ${tooth.cy.toFixed(1)})`} d={toothPath(tooth)} />
          ))}
        </g>
      </svg>
    );
  }

  const shown = ANCHORS.filter((a) => (depth === 'body' ? a.depth === 'body' : true) && live.includes(a.key) && !(depth === 'head' && a.key === 'head'));
  return (
    <svg ref={svg} viewBox={VIEWS.body.join(' ')} className="anatomy-body h-full w-full" aria-hidden="true" onPointerMove={onMove} onPointerLeave={() => setTilt([0, 0])}>
      <defs>
        <radialGradient id="anatomy-figure" cx="50%" cy="32%" r="72%">
          <stop offset="0" stopColor="var(--color-scene-figure)" stopOpacity={0.55} />
          <stop offset="1" stopColor="var(--color-scene-deep)" stopOpacity={0.9} />
        </radialGradient>
      </defs>
      <g style={layer(6)}>
        <ellipse className="fill-scene-glow/10" cx={200} cy={380} rx={190} ry={380} />
      </g>
      <g style={layer(2)}>
        <path fill="url(#anatomy-figure)" className={cn(skin ? 'stroke-scene-line' : 'stroke-scene-line/80')} strokeWidth={skin ? 3 : 1.5} d={OUTLINE} />
        <path className="fill-none stroke-scene-line/20" d={CENTRE_LINE} />
      </g>
      <g style={layer(3)}>
        {shown.map((anchor) =>
          anchor.shapes.map((shape, i) => (
            <g key={`${anchor.key}-${i}`} onPointerEnter={() => onHover(anchor.key)} onPointerLeave={() => onHover(null)} onClick={() => onSelect(anchor.key)}>
              {renderShape(shape, `${anchor.key}-${i}`, regionClass(active === anchor.key || hover === anchor.key))}
            </g>
          ))
        )}
      </g>
    </svg>
  );
}

export default SvgAnatomy;
