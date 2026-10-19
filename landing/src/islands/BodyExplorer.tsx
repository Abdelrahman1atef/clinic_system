import { useState } from 'react';
import { Button, cn } from '@clinic/ui';
import { fill } from '../i18n/fill';
import { useCopy } from './copy';
import { nameOf, specialtiesOfRegion, type Lang, type Region, type Snapshot, type Specialty } from '../data/site';
import { StatusChip } from './StatusChip';

/**
 * 031 (LANDING §5 S3; research R4): explore by body — a front-facing 2D figure whose regions light up, beside the same
 * regions as a list of buttons in head-to-toe order (the accessible way in: keyboard, screen readers, touch). Regions come
 * from the registry; one without a place on the drawing still has its button (e.g. *Skin*, *Whole person*).
 */
interface Hotspot {
  /** Registry region slug (or its anchor key). */
  key: string;
  shape: { kind: 'circle'; cx: number; cy: number; r: number } | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number };
}

const HOTSPOTS: Hotspot[] = [
  { key: 'head-and-neck', shape: { kind: 'circle', cx: 100, cy: 52, r: 34 } },
  { key: 'eyes', shape: { kind: 'ellipse', cx: 100, cy: 46, rx: 18, ry: 6 } },
  { key: 'face', shape: { kind: 'ellipse', cx: 100, cy: 56, rx: 24, ry: 22 } },
  { key: 'mouth', shape: { kind: 'ellipse', cx: 100, cy: 70, rx: 10, ry: 5 } },
];

export const hotspotFor = (region: Region) => HOTSPOTS.find((h) => h.key === region.slug || h.key === region.anchor_key);

/** Regions offered as buttons: top-level ones and those that have a hotspot, in the registry's order. */
export const explorableRegions = (snapshot: Snapshot): Region[] => snapshot.specialties.regions.filter((r) => r.parent === null || hotspotFor(r));

export interface BodyExplorerProps {
  lang: Lang;
  snapshot: Snapshot;
  onSelect: (specialty: Specialty, region: Region) => void;
  onRegion?: (region: Region) => void;
}

export function BodyExplorer({ lang, snapshot, onSelect, onRegion }: BodyExplorerProps) {
  const t = useCopy().journey;
  const regions = explorableRegions(snapshot);
  const [active, setActive] = useState<Region | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const choose = (region: Region) => {
    setActive(region);
    onRegion?.(region);
  };
  const list = active ? specialtiesOfRegion(active.slug, snapshot) : [];

  return (
    <div className="grid gap-ds-6 md:grid-cols-[240px_1fr]">
      <svg viewBox="0 0 200 420" className="mx-auto h-80 w-auto" aria-hidden="true">
        {/* A plain, original silhouette — head, neck, torso, arms, legs. */}
        <g className="fill-surface-subtle stroke-border" strokeWidth="2">
          <circle cx="100" cy="52" r="34" />
          <rect x="88" y="84" width="24" height="18" rx="6" />
          <path d="M52 108 Q100 92 148 108 L156 236 Q100 252 44 236 Z" />
          <path d="M52 112 L22 230 L36 234 L62 130 Z" />
          <path d="M148 112 L178 230 L164 234 L138 130 Z" />
          <path d="M60 240 L72 404 L94 404 L98 252 Z" />
          <path d="M140 240 L128 404 L106 404 L102 252 Z" />
        </g>
        {regions.map((region) => {
          const spot = hotspotFor(region);
          if (!spot) return null;
          const on = active?.slug === region.slug || hover === region.slug;
          const className = cn('cursor-pointer transition-colors duration-base', on ? 'fill-primary/40 stroke-primary' : 'fill-primary/10 stroke-primary/40');
          const common = { className, strokeWidth: 2, onClick: () => choose(region), onMouseEnter: () => setHover(region.slug), onMouseLeave: () => setHover(null) };
          return spot.shape.kind === 'circle' ? (
            <circle key={region.slug} {...common} cx={spot.shape.cx} cy={spot.shape.cy} r={spot.shape.r} />
          ) : (
            <ellipse key={region.slug} {...common} cx={spot.shape.cx} cy={spot.shape.cy} rx={spot.shape.rx} ry={spot.shape.ry} />
          );
        })}
      </svg>
      <div>
        <p id="body-regions-label" className="mb-ds-3 text-md font-semibold text-text">{t.body_label}</p>
        <ul aria-labelledby="body-regions-label" className="flex flex-wrap gap-ds-2">
          {regions.map((region) => (
            <li key={region.slug}>
              <Button
                variant={active?.slug === region.slug ? 'primary' : 'secondary'}
                size="sm"
                aria-pressed={active?.slug === region.slug}
                onClick={() => choose(region)}
                onMouseEnter={() => setHover(region.slug)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(region.slug)}
                onBlur={() => setHover(null)}
              >
                {region.slug === 'whole-body' ? t.whole_person : nameOf(region, lang)}
              </Button>
            </li>
          ))}
        </ul>
        {active && (
          <section aria-live="polite" className="mt-ds-5 rounded-md border border-border bg-surface p-ds-4">
            <h3 className="mb-ds-3 text-h3 text-text">{fill(t.region_specialties, lang, { region: nameOf(active, lang) })}</h3>
            {list.length === 0 ? (
              <p className="text-md text-text-secondary">{t.no_specialties_here}</p>
            ) : (
              <ul className="space-y-ds-2">
                {list.map((specialty) => (
                  <li key={specialty.slug}>
                    <Button variant="ghost" className="w-full justify-between" onClick={() => onSelect(specialty, active)}>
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
