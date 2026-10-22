import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, SegmentedControl } from '@clinic/ui';
import { fill } from '../i18n/fill';
import { useCopy } from './copy';
import { nameOf, type Lang, type Region, type Snapshot, type Specialty } from '../data/site';
import { StatusChip } from './StatusChip';
import { track } from './track';
import type { Depth } from './explorer/anatomy';
import type { AnatomyLayer } from './explorer/AnatomyRenderer';
import { SvgAnatomy } from './explorer/SvgAnatomy';
import { LabelCard } from './explorer/LabelCard';
import { ARCH_ANCHORS, liveAnchors, placeRegions, regionAt, type PlacedRegion } from './explorer/regions';

/**
 * 033 (MVP v1.28 G29; LANDING §5 S3): explore by body — the 2.5D drawing beside the same regions as buttons (the equal
 * keyboard / screen-reader path, head-to-toe). Hover or focus shows the label card; choosing a region zooms in (the
 * head opens its details, the mouth opens the dental arch) and lists its specialties; Escape or *Zoom out* steps back.
 * The drawing is positioned left-to-right in both languages (anatomy is never mirrored).
 * 036 (MVP v1.32 G33): at body depth a *Skin / Skeleton / Organs* choice (a radio group) brings one layer of the figure
 * forward; it changes only the picture, sends no event, and is kept for the visit across the zoom.
 */
export interface BodyExplorerProps {
  lang: Lang;
  snapshot: Snapshot;
  onSelect: (specialty: Specialty, region: Region) => void;
  onRegion?: (region: Region) => void;
}

export function BodyExplorer({ lang, snapshot, onSelect, onRegion }: BodyExplorerProps) {
  const t = useCopy().journey;
  const placed = useMemo(() => placeRegions(snapshot), [snapshot]);
  const [depth, setDepth] = useState<Depth>('body');
  const [active, setActive] = useState<PlacedRegion | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [layer, setLayer] = useState<AnatomyLayer>('organs');
  const heading = useRef<HTMLHeadingElement>(null);

  const live = useMemo(() => {
    const drawn = liveAnchors(placed, depth).map((a) => a.key);
    const arch = depth === 'mouth' ? ARCH_ANCHORS.filter((key) => placed.some((p) => p.anchor === key && p.specialties.length > 0)) : [];
    return [...drawn, ...arch];
  }, [placed, depth]);

  /** The buttons beside the drawing: the regions of this depth (and, on the body, the ones without a place on it). */
  const buttons = placed.filter((p) => (depth === 'body' ? p.depth === 'body' || p.depth === null : p.depth === depth) && (p.specialties.length > 0 || p.anchor === 'whole' || p.anchor === 'skin'));

  const choose = (p: PlacedRegion) => {
    setActive(p);
    onRegion?.(p.region);
    const zoom: Depth | null = p.anchor === 'head' && depth === 'body' ? 'head' : p.anchor === 'mouth' ? 'mouth' : null;
    if (zoom) setDepth(zoom);
    track('body_region_selected', { region: p.region.slug, ...(zoom ? { depth: zoom } : {}) });
  };

  const zoomOut = () => {
    setActive(null);
    setDepth((d) => (d === 'mouth' ? 'head' : 'body'));
    track('body_zoom_out', { depth });
  };

  useEffect(() => {
    // A button under the pointer may vanish with the depth (no pointer-leave): drop its label card too.
    setHover(null);
    heading.current?.focus({ preventScroll: true });
  }, [depth]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && depth !== 'body') zoomOut();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const card = hover ? regionAt(placed, hover) ?? null : active;
  const list = active?.specialties ?? [];

  return (
    <div className="grid gap-ds-6 md:grid-cols-[minmax(240px,320px)_1fr]">
      <div className="mx-auto w-full max-w-80 space-y-ds-3">
        {/* The row keeps its height at every depth, so the drawing never jumps when the choice hides. */}
        <div className="flex min-h-ds-8 items-center justify-center">
          {depth === 'body' && (
            <SegmentedControl<AnatomyLayer>
              name="anatomy-layer"
              aria-label={t.layer_label}
              value={layer}
              onChange={(next) => next && setLayer(next)}
              options={[
                { value: 'skin', label: t.layer_skin },
                { value: 'skeleton', label: t.layer_skeleton },
                { value: 'organs', label: t.layer_organs },
              ]}
              size="sm"
              className="flex justify-center"
            />
          )}
        </div>
        <div dir="ltr" className="relative aspect-[1/2] w-full">
          <SvgAnatomy
            depth={depth}
            live={live}
            active={active?.anchor ?? null}
            hover={hover}
            skin={hover === 'skin' || active?.anchor === 'skin' || (depth === 'body' && layer === 'skin')}
            layer={layer}
            onHover={setHover}
            onSelect={(anchor) => {
              const p = regionAt(placed, anchor);
              if (p) choose(p);
            }}
          />
        </div>
      </div>
      <div className="space-y-ds-4">
        <div className="flex items-center justify-between gap-ds-3">
          <h3 ref={heading} tabIndex={-1} className="text-md font-semibold text-text outline-none">
            {depth === 'body' ? t.body_label : depth === 'head' ? t.head_label : t.mouth_label}
          </h3>
          {depth !== 'body' && (
            <Button variant="ghost" size="sm" onClick={zoomOut}>
              {t.zoom_out}
            </Button>
          )}
        </div>
        <ul className="flex flex-wrap gap-ds-2" aria-label={t.body_label}>
          {buttons.map((p) => (
            <li key={p.region.slug}>
              <Button
                variant={active?.region.slug === p.region.slug ? 'primary' : 'secondary'}
                size="sm"
                aria-pressed={active?.region.slug === p.region.slug}
                onClick={() => choose(p)}
                onMouseEnter={() => p.anchor && setHover(p.anchor)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => p.anchor && setHover(p.anchor)}
                onBlur={() => setHover(null)}
              >
                {p.anchor === 'whole' ? t.whole_person : nameOf(p.region, lang)}
              </Button>
            </li>
          ))}
        </ul>
        <LabelCard placed={card} lang={lang} />
        {active && (
          <section aria-live="polite" className="scene-glass rounded-lg p-ds-4">
            <h4 className="mb-ds-3 text-h3 text-text">{fill(t.region_specialties, lang, { region: active.anchor === 'whole' ? t.whole_person : nameOf(active.region, lang) })}</h4>
            {list.length === 0 ? (
              <p className="text-md text-text-secondary">{t.no_specialties_here}</p>
            ) : (
              <ul className="space-y-ds-2">
                {list.map((specialty) => (
                  <li key={specialty.slug}>
                    <Button variant="ghost" className="w-full justify-between" onClick={() => onSelect(specialty, active.region)}>
                      <span>{nameOf(specialty, lang)}</span>
                      <StatusChip status={specialty.status} lang={lang} />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

export default BodyExplorer;
