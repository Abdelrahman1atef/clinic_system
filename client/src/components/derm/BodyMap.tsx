import { useMemo, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { DermSide, DermView, Lesion } from '../../api/derm';
import { Button, LIGHT_ISLAND, SegmentedControl, Select, cn, lightIslandClassName } from '../ui';
import { BODY_SITES, SITE_SHAPES, VIEW_HEIGHT, VIEW_WIDTH, centreOf, sideAt, siteOf, type SiteShape } from './bodySites';
import { isFlagged } from './flags';

export interface PlacedLesion {
  body_site: string;
  view: DermView;
  side: DermSide;
  pos_x: number;
  pos_y: number;
}

export interface BodyMapProps {
  lesions: readonly Lesion[];
  selectedId?: string | null;
  onSelectLesion?: (id: string) => void;
  /** Present when the viewer may record lesions: a click on a site (or the keyboard form) places a new one. */
  onPlace?: (placed: PlacedLesion) => void;
}

const VIEWS: readonly DermView[] = ['front', 'back'];

/** The standing figure behind the click shapes — drawn in code, original artwork (research R14). */
function Silhouette() {
  return (
    <g className="fill-surface-subtle stroke-border" strokeWidth={1.5}>
      <ellipse cx={100} cy={42} rx={26} ry={32} />
      <rect x={89} y={72} width={22} height={22} rx={6} />
      <path d="M66 96 Q100 84 134 96 L138 232 Q100 248 62 232 Z" />
      <path d="M64 98 L44 100 L34 240 L30 300 L54 300 L58 240 L66 170 Z" />
      <path d="M136 98 L156 100 L166 240 L170 300 L146 300 L142 240 L134 170 Z" />
      <path d="M70 236 L98 240 L96 420 L98 444 L70 444 L72 420 Z" />
      <path d="M130 236 L102 240 L104 420 L102 444 L130 444 L128 420 Z" />
    </g>
  );
}

const shapeProps = (s: SiteShape) =>
  s.kind === 'rect' ? { x: s.x, y: s.y, width: s.w, height: s.h, rx: 4 } : { cx: s.x, cy: s.y, rx: s.w, ry: s.h };

/**
 * 038 (MVP v1.34 §27, FR-008): the body map — front and back views with every BAD body site selectable by pointer, the
 * patient's numbered lesion markers, and the keyboard path (site, view and side choosers + *Place lesion*). The drawing
 * is a light island and is never mirrored in right-to-left layouts.
 */
export function BodyMap({ lesions, selectedId, onSelectLesion, onPlace }: BodyMapProps) {
  const { t } = useTranslation();
  const [site, setSite] = useState('trunk');
  const def = siteOf(site);
  const [view, setView] = useState<DermView>('front');
  const [side, setSide] = useState<DermSide>('none');
  const effectiveView = def && def.views.includes(view) ? view : (def?.views[0] ?? 'front');
  const effectiveSide: DermSide = def?.sided ? side : 'none';

  const siteOptions = useMemo(
    () => BODY_SITES.map((s) => ({ value: s.slug, label: t(`derm.sites.${s.slug}`) })).sort((a, b) => a.label.localeCompare(b.label)),
    [t],
  );

  const placeAt = (event: MouseEvent<SVGElement>, shape: SiteShape) => {
    if (!onPlace) return;
    const svg = (event.currentTarget as SVGElement).ownerSVGElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * VIEW_WIDTH;
    const y = ((event.clientY - rect.top) / rect.height) * VIEW_HEIGHT;
    const sided = siteOf(shape.site)?.sided ?? false;
    onPlace({
      body_site: shape.site,
      view: shape.view,
      side: sideAt(x, shape.view, sided),
      pos_x: Math.round((x / VIEW_WIDTH) * 1000) / 1000,
      pos_y: Math.round((y / VIEW_HEIGHT) * 1000) / 1000,
    });
  };

  const placeFromForm = () => {
    if (!onPlace) return;
    const at = centreOf(site, effectiveView, effectiveSide);
    if (at) onPlace({ body_site: site, view: effectiveView, side: effectiveSide, ...at });
  };

  return (
    <div className="space-y-ds-4">
      <div {...LIGHT_ISLAND} dir="ltr" className={cn(lightIslandClassName, 'grid grid-cols-2 gap-ds-4 rounded-md p-ds-3')}>
        {VIEWS.map((v) => (
          <figure key={v} className="m-0 text-center">
            <svg viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`} className="mx-auto h-auto w-full max-w-xs" role="img" aria-label={t(`derm.map.view_${v}`)}>
              <Silhouette />
              <g aria-hidden="true">
                {SITE_SHAPES.filter((s) => s.view === v).map((s, i) => {
                  const Tag = s.kind === 'rect' ? 'rect' : 'ellipse';
                  return (
                    <Tag
                      key={`${s.site}-${i}`}
                      {...shapeProps(s)}
                      data-site={s.site}
                      className={cn('fill-primary opacity-0 transition-opacity', onPlace && 'cursor-crosshair hover:opacity-20')}
                      onClick={(e) => placeAt(e, s)}
                    >
                      <title>{t(`derm.sites.${s.site}`)}</title>
                    </Tag>
                  );
                })}
              </g>
              <g>
                {lesions
                  .filter((l) => l.view === v)
                  .map((l) => {
                    const cx = l.pos_x * VIEW_WIDTH;
                    const cy = l.pos_y * VIEW_HEIGHT;
                    const tone = l.status !== 'active' ? 'fill-text-faint' : isFlagged(l) ? 'fill-danger' : 'fill-primary';
                    return (
                      <g
                        key={l.id}
                        data-lesion={l.number}
                        className={cn(onSelectLesion && 'cursor-pointer')}
                        onClick={() => onSelectLesion?.(l.id)}
                        aria-hidden="true"
                      >
                        <circle cx={cx} cy={cy} r={l.id === selectedId ? 9 : 7} className={cn(tone, l.id === selectedId && 'stroke-text')} strokeWidth={2} />
                        <text x={cx} y={cy + 3.5} textAnchor="middle" className="fill-on-primary text-xs font-semibold">
                          {l.number}
                        </text>
                      </g>
                    );
                  })}
              </g>
            </svg>
            <figcaption className="text-sm text-text-secondary">{t(`derm.map.view_${v}`)}</figcaption>
          </figure>
        ))}
      </div>

      {onPlace && (
        <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-end">
          <Select name="derm-site" label={t('derm.map.site')} options={siteOptions} value={site} onChange={(e) => setSite(e.target.value)} />
          {def && def.views.length > 1 && (
            <SegmentedControl
              name="derm-view"
              label={t('derm.map.view')}
              size="sm"
              value={effectiveView}
              onChange={(value) => value && setView(value)}
              options={def.views.map((v) => ({ value: v, label: t(`derm.map.view_${v}`) }))}
            />
          )}
          {def?.sided && (
            <SegmentedControl
              name="derm-side"
              label={t('derm.fields.side')}
              size="sm"
              value={effectiveSide}
              onChange={(value) => setSide(value ?? 'none')}
              options={(['right', 'midline', 'left'] as const).map((s) => ({ value: s, label: t(`derm.sides.${s}`) }))}
              allowDeselect
            />
          )}
          <Button variant="secondary" onClick={placeFromForm}>
            {t('derm.map.place')}
          </Button>
        </div>
      )}
    </div>
  );
}

export default BodyMap;
