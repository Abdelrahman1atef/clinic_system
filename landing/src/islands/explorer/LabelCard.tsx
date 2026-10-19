import { fill } from '../../i18n/fill';
import { nameOf, type Lang } from '../../data/site';
import { useCopy } from '../copy';
import { StatusChip } from '../StatusChip';
import { workflowCount } from '../workspace/workspace';
import type { PlacedRegion } from './regions';

/**
 * 033 (LANDING §5 S3): the glass card for the region under the pointer or keyboard focus — its name, its specialties
 * with their status in words, and "N workflows" (included coverage lines) for available ones. Announced politely; hover
 * itself is never tracked.
 */
export function LabelCard({ placed, lang }: { placed: PlacedRegion | null; lang: Lang }) {
  const t = useCopy().journey;
  return (
    <div aria-live="polite" className="min-h-28">
      {placed && (
        <div className="scene-glass rounded-lg p-ds-4">
          <p className="text-md font-semibold text-text">{placed.region.slug === 'whole-body' ? t.whole_person : nameOf(placed.region, lang)}</p>
          {placed.specialties.length === 0 ? (
            <p className="mt-ds-1 text-sm text-text-secondary">{t.no_specialties_here}</p>
          ) : (
            <ul className="mt-ds-2 space-y-ds-1">
              {placed.specialties.slice(0, 6).map((specialty) => {
                const count = workflowCount(specialty);
                return (
                  <li key={specialty.slug} className="flex flex-wrap items-center gap-ds-2 text-sm text-text">
                    <span>{nameOf(specialty, lang)}</span>
                    <StatusChip status={specialty.status} lang={lang} />
                    {count !== null && <span className="text-text-secondary">{fill(t.workflows, lang, { count })}</span>}
                  </li>
                );
              })}
              {placed.specialties.length > 6 && <li className="text-sm text-text-secondary">{fill(t.and_more, lang, { count: placed.specialties.length - 6 })}</li>}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export default LabelCard;
