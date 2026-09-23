import { useId, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { ToothCondition } from '../../api/dental';
import { Button, FormField, cn } from '../ui';
import { TOOTH_SURFACES, surfacesFor, type ToothSurface } from './teeth';
import { ZONES, crownForToothNumber, round, severityForSurface, type Severity } from './geometry';

export interface SurfacePickerProps {
  toothNumber: number;
  /** Selected surfaces; an empty list means the whole tooth. */
  value: readonly string[];
  onChange: (surfaces: string[]) => void;
  /** The tooth's conditions — open ones are tinted beneath the selection. */
  conditions?: readonly ToothCondition[];
  /** The condition being edited, left out of the tint (it is the selection). */
  excludeConditionId?: string;
  label?: string;
  error?: string;
}

const canonical = (surfaces: Iterable<string>): string[] => {
  const set = new Set(surfaces);
  return TOOTH_SURFACES.filter((s) => set.has(s));
};

/**
 * FR-024 surface picker: the tooth's own anatomical crown, enlarged and upright (B on top, L at the
 * bottom) with M toward the midline exactly as on the odontogram (research R14–R16).
 */
export function SurfacePicker({ toothNumber, value, onChange, conditions = [], excludeConditionId, label, error }: SurfacePickerProps) {
  const { t, i18n } = useTranslation();
  const clipId = `surface-picker-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const placed = crownForToothNumber(toothNumber);
  if (!placed) return null;

  const { crown, mirrored } = placed;
  const zones = ZONES.get(crown.slot)!;
  const valid = surfacesFor(toothNumber);
  const selected = new Set(value);
  const whole = value.length === 0;

  const others = conditions.filter((c) => c.id !== excludeConditionId);
  const tints = valid
    .map((surface) => [surface, severityForSurface(others, surface)] as const)
    .filter((entry): entry is readonly [ToothSurface, Severity] => entry[1] !== null);

  // Rotate the crown so its buccal side points up, then mirror the patient's left-hand quadrants.
  const angle = -90 - (Math.atan2(crown.outward.y, crown.outward.x) * 180) / Math.PI;
  const transform = `scale(${mirrored ? -1 : 1}, 1) rotate(${round(angle)}) translate(${-crown.center.x}, ${-crown.center.y})`;

  const { width: w, height: h } = crown.bounds;
  const extentOut = (Math.abs(crown.outward.x) * w + Math.abs(crown.outward.y) * h) / 2;
  const extentAlong = (Math.abs(crown.mesial.x) * w + Math.abs(crown.mesial.y) * h) / 2;
  const inner = crown.radius * 0.4;
  const outD = round((inner + extentOut) / 2);
  const alongD = round((inner + extentAlong) / 2);
  const mesialX = mirrored ? -alongD : alongD;
  const letters: Record<ToothSurface, { x: number; y: number; side: string }> = {
    B: { x: 0, y: -outD, side: 'top' },
    L: { x: 0, y: outD, side: 'bottom' },
    M: { x: mesialX, y: 0, side: mirrored ? 'left' : 'right' },
    D: { x: -mesialX, y: 0, side: mirrored ? 'right' : 'left' },
    O: { x: 0, y: 0, side: 'centre' },
    I: { x: 0, y: 0, side: 'centre' },
  };
  const halfX = round(extentAlong + 6);
  const halfY = round(extentOut + 6);

  const toggle = (surface: ToothSurface) => {
    const next = new Set(selected);
    if (next.has(surface)) next.delete(surface);
    else next.add(surface);
    onChange(canonical(next));
  };
  const handleKey = (surface: ToothSurface) => (e: KeyboardEvent<SVGPolygonElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle(surface);
    }
  };

  const summary = whole
    ? t('dental.surface_picker.whole_tooth')
    : t('dental.surface_picker.selected', {
        surfaces: canonical(value)
          .map((s) => t(`dental.surface.${s}`))
          .join(i18n.language === 'ar' ? '، ' : ', '),
      });

  return (
    <FormField label={label} error={error} hint={t('dental.surface_picker.hint')}>
      <div className="flex flex-col items-center gap-ds-4 rounded-md border border-border bg-surface-subtle p-ds-4 sm:flex-row sm:justify-center">
        <div dir="ltr" className="w-48 max-w-full shrink-0" data-testid="surface-picker">
        <svg
          viewBox={`${-halfX} ${-halfY} ${halfX * 2} ${halfY * 2}`}
          className="h-auto w-full select-none"
          role="group"
          aria-label={label ?? t('dental.condition_dialog.surfaces')}
        >
          <defs>
            <clipPath id={clipId}>
              <path d={crown.outline} />
            </clipPath>
          </defs>
          <g transform={transform}>
            <path d={crown.outline} className="fill-surface" />
            <g clipPath={`url(#${clipId})`}>
              {tints.map(([surface, severity]) => (
                <polygon
                  key={`tint-${surface}`}
                  data-existing={severity}
                  data-existing-surface={surface}
                  points={zones[surface]}
                  fillOpacity={0.3}
                  className={cn('pointer-events-none', severity === 'active' ? 'fill-danger' : 'fill-warning')}
                />
              ))}
              {whole && <path d={crown.outline} fillOpacity={0.28} className="pointer-events-none fill-primary" data-whole="true" />}
              {valid.map((surface) => {
                const on = selected.has(surface);
                return (
                  <polygon
                    key={surface}
                    role="button"
                    tabIndex={0}
                    aria-pressed={on}
                    aria-label={t(`dental.surface.${surface}`)}
                    data-surface={surface}
                    points={zones[surface]}
                    fillOpacity={on ? 0.6 : undefined}
                    strokeWidth={0.6}
                    className={cn(
                      'cursor-pointer outline-none stroke-text-faint transition-colors duration-fast ease-ds focus-visible:stroke-primary focus-visible:stroke-2',
                      on ? 'fill-primary' : 'fill-transparent hover:fill-primary-soft',
                    )}
                    onClick={() => toggle(surface)}
                    onKeyDown={handleKey(surface)}
                  >
                    <title>{t(`dental.surface.${surface}`)}</title>
                  </polygon>
                );
              })}
            </g>
            <path d={crown.outline} className="pointer-events-none fill-none stroke-text-faint" strokeWidth={1.5} strokeLinejoin="round" />
            {crown.highlights.map((d) => (
              <path key={d} d={d} className="pointer-events-none fill-none stroke-text-faint" strokeWidth={0.8} strokeLinecap="round" strokeLinejoin="round" />
            ))}
          </g>
          {valid.map((surface) => (
            <text
              key={`letter-${surface}`}
              x={letters[surface].x}
              y={letters[surface].y}
              data-letter={surface}
              data-side={letters[surface].side}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={round(Math.min(halfX, halfY) * 0.3)}
              aria-hidden="true"
              className={cn('pointer-events-none font-semibold', selected.has(surface) ? 'fill-surface' : 'fill-text-secondary')}
            >
              {surface}
            </text>
          ))}
        </svg>
        </div>
        <div className="flex flex-col items-center gap-ds-2 sm:items-start">
          <Button variant={whole ? 'primary' : 'secondary'} size="sm" aria-pressed={whole} onClick={() => !whole && onChange([])}>
            {t('dental.surface_picker.whole_tooth')}
          </Button>
          <p className="text-sm text-text" aria-live="polite" data-testid="surface-summary">
            {summary}
          </p>
          {tints.length > 0 && (
            <p className="flex items-center gap-ds-1 text-[12px] text-text-secondary">
              <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm bg-danger opacity-40" />
              {t('dental.surface_picker.existing')}
            </p>
          )}
        </div>
      </div>
    </FormField>
  );
}

export default SurfacePicker;
