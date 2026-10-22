import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cn } from '@clinic/ui';
import { ANCHORS, ARCH_VIEW, CENTRE_LINE, ORGAN_DETAILS, OUTLINE, SKELETON, VIEWS, archOutlines, archTeeth, toothPath, type Anchor, type Box, type Shape } from './anatomy';
import { reducedMotion, zoomViewBox } from '../motion';
import type { AnatomyLayer, AnatomyRendererProps } from './AnatomyRenderer';

/**
 * 033 (LANDING §5 S3, §15; MVP v1.28 G29): the 2.5D renderer — layered SVG, a gentle parallax on fine pointers, and a
 * camera zoom between the body and the head (the same drawing) or a cross-fade into the dental arch (its own drawing).
 * Decorative for assistive technology: the explorer's button list is the accessible path, so every shape here is
 * `aria-hidden` and mirrors a button.
 * 036 (MVP v1.32 G33–G34; research R3, R4): at body depth the layers are halo → skin → skeleton → organs → hit
 * targets. The chosen layer is drawn at full strength and the others dimmed per element, so a lit organ is always fully
 * visible; only organs whose region has specialties react. The organs group is keyed by depth, so coming back to the
 * body replays the opening heartbeat and breath (CSS in scene.css, none under reduced motion).
 */
const ARCH_TEETH = archTeeth();
const ARCH_LINES = archOutlines(ARCH_TEETH);
const BODY_ANCHORS = ANCHORS.filter((a) => a.depth === 'body');

const renderShape = (shape: Shape, key: string, className: string, extra: Record<string, unknown> = {}) =>
  shape.kind === 'ellipse' ? (
    <ellipse key={key} className={className} cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} {...extra} />
  ) : (
    <path key={key} className={className} d={shape.d} {...extra} />
  );

const regionClass = (on: boolean) =>
  cn('cursor-pointer transition-[fill-opacity,stroke-opacity] duration-base', on ? 'fill-scene-region-active/60 stroke-scene-region-active' : 'fill-scene-region/20 stroke-scene-region/70');

/** Per-element dimming of the layers not in front (research R4); joints count as part of the skeleton. */
const organDim = (layer: AnatomyLayer, joint: boolean) => (layer === 'skin' ? 'opacity-25' : layer === 'skeleton' && !joint ? 'opacity-30' : undefined);
const SKELETON_DIM: Record<AnatomyLayer, string> = { organs: 'opacity-20', skeleton: 'opacity-90', skin: 'opacity-15' };
/** Resting colour of a live organ: the heart and the kidneys are filled more, so they read among the others. */
const organFill = (part: Shape['part']) =>
  part === 'heart' ? 'fill-scene-organ/55 stroke-scene-organ' : part === 'kidney' || part === 'bladder' ? 'fill-scene-organ/45 stroke-scene-organ/90' : 'fill-scene-organ/30 stroke-scene-organ/90';
const SKIN_FILL: Record<AnatomyLayer, number> = { organs: 0.8, skeleton: 0.45, skin: 1 };

export function SvgAnatomy({ depth, live, active, hover, skin, layer, onHover, onSelect }: AnatomyRendererProps) {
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
  const parallax = (depthPx: number) => (fine ? { transform: `translate(${tilt[0] * depthPx}px, ${tilt[1] * depthPx}px)` } : undefined);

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

  const isLive = (key: string) => live.includes(key);
  const isLit = (key: string) => isLive(key) && (active === key || hover === key);
  const pointer = (key: string) => (isLive(key) ? { onPointerEnter: () => onHover(key), onPointerLeave: () => onHover(null), onClick: () => onSelect(key) } : {});
  const body = depth === 'body';

  const organShape = (anchor: Anchor, shape: Shape, i: number) => {
    const joint = shape.part === 'joint';
    const lit = isLit(anchor.key);
    const element = renderShape(
      shape,
      `${anchor.key}-${i}`,
      cn(
        'anatomy-organ transition-[fill-opacity,stroke-opacity,opacity] duration-base',
        shape.part === 'heart' && 'anatomy-heart',
        shape.part === 'lung' && 'anatomy-lung',
        isLive(anchor.key) ? 'is-live cursor-pointer' : 'pointer-events-none',
        lit && 'is-lit',
        lit && hover === anchor.key && 'is-pointed',
        lit
          ? 'fill-scene-region-active/60 stroke-scene-region-active'
          : joint
            ? 'fill-scene-bone/30 stroke-scene-bone/80'
            : isLive(anchor.key)
              ? organFill(shape.part)
              : 'fill-scene-organ/15 stroke-scene-organ/50',
        !lit && organDim(layer, joint)
      ),
      { 'data-part': shape.part, 'data-anchor': anchor.key, strokeWidth: 1.2, ...pointer(anchor.key) }
    );
    // The opening motion runs on a wrapper, the pointed loop on the organ itself (scene.css).
    return shape.part === 'heart' || shape.part === 'lung' ? (
      <g key={`${anchor.key}-${i}`} className={shape.part === 'heart' ? 'anatomy-motion-heart' : 'anatomy-motion-lung'}>
        {element}
      </g>
    ) : (
      element
    );
  };

  const shownRegions = ANCHORS.filter((a) => a.depth === 'head' && depth === 'head' && isLive(a.key));
  return (
    <svg ref={svg} viewBox={VIEWS.body.join(' ')} className="anatomy-body h-full w-full" aria-hidden="true" data-layer={layer} onPointerMove={onMove} onPointerLeave={() => setTilt([0, 0])}>
      <defs>
        <radialGradient id="anatomy-figure" cx="50%" cy="32%" r="72%">
          <stop offset="0" stopColor="var(--color-scene-figure)" stopOpacity={0.55} />
          <stop offset="1" stopColor="var(--color-scene-deep)" stopOpacity={0.9} />
        </radialGradient>
      </defs>
      <g style={parallax(6)}>
        <ellipse className="fill-scene-glow/10" cx={200} cy={380} rx={190} ry={380} />
      </g>
      <g style={parallax(2)}>
        <path
          fill="url(#anatomy-figure)"
          fillOpacity={body ? SKIN_FILL[layer] : 1}
          className={cn('anatomy-skin transition-[stroke-width] duration-base', skin ? 'is-skin stroke-scene-line' : 'stroke-scene-line/80')}
          strokeWidth={skin ? 3 : 1.5}
          d={OUTLINE}
        />
        <path className="fill-none stroke-scene-line/20" d={CENTRE_LINE} />
      </g>
      {body && (
        <g key="skeleton" className={cn('anatomy-skeleton pointer-events-none fill-none stroke-scene-bone transition-opacity duration-base', SKELETON_DIM[layer])} strokeLinecap="round" strokeLinejoin="round" style={parallax(2.5)}>
          {SKELETON.map((bone, i) => (
            <path key={i} d={bone.d} strokeWidth={bone.w} />
          ))}
        </g>
      )}
      {body && (
        <g key={`organs-${depth}`} className="anatomy-organs" style={parallax(3)}>
          {BODY_ANCHORS.flatMap((anchor) => anchor.shapes.map((shape, i) => (shape.part ? organShape(anchor, shape, i) : null)))}
          <g className="pointer-events-none fill-none">
            {ORGAN_DETAILS.map(({ anchor, d }, i) => (
              <path key={i} d={d} strokeWidth={1} className={cn(isLit(anchor) ? 'stroke-scene-region-active' : 'stroke-scene-organ/60', !isLit(anchor) && organDim(layer, false))} />
            ))}
          </g>
        </g>
      )}
      {body && (
        <g className="anatomy-hits" style={parallax(3)}>
          {BODY_ANCHORS.filter((a) => isLive(a.key)).flatMap((anchor) =>
            anchor.shapes.map((shape, i) =>
              shape.hit
                ? renderShape(
                    shape,
                    `${anchor.key}-hit-${i}`,
                    cn(
                      'anatomy-hit cursor-pointer transition-[fill-opacity,stroke-opacity] duration-base',
                      // An anchor with no organ of its own (the head) glows on its target when lit.
                      anchor.shapes.some((s) => s.part) || !isLit(anchor.key) ? 'fill-scene-region/0 stroke-none' : 'fill-scene-region-active/10 stroke-scene-region-active/60'
                    ),
                    { 'data-anchor': anchor.key, ...pointer(anchor.key) }
                  )
                : null
            )
          )}
        </g>
      )}
      <g style={parallax(3)}>
        {shownRegions.map((anchor) =>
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
