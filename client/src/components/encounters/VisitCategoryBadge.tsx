import { useTranslation } from 'react-i18next';
import { cn } from '../ui';
import { CATEGORY_TONE, ROW_CATEGORIES, type RowCategory } from './visitCategory';

/**
 * 021 US16 (FR-107) / US20 (FR-124): a visit category as a label in its `--color-visit-*` colours — the waiting-list
 * row, the pre-visit box and the visit strip. The text names the category, so colour is never the only signal.
 */
export function VisitCategoryBadge({ category, className, providerView = false }: { category: RowCategory; className?: string; providerView?: boolean }) {
  const { t } = useTranslation();
  return (
    <span
      data-category={category}
      className={cn(
        'inline-flex items-center gap-ds-1 whitespace-nowrap rounded-pill border px-[11px] py-[3px] text-[12px] font-semibold leading-[1.55]',
        CATEGORY_TONE[category].label,
        className
      )}
    >
      <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', CATEGORY_TONE[category].dot)} />
      {providerView && category === 'new_consultation' ? t('visitCategory.new_visit') : t(`visitCategory.category.${category}`)}
    </span>
  );
}

/** The key to the waiting list's row colours (FR-107): every category with its colour and name. */
export function VisitCategoryLegend({ className, providerView = false }: { className?: string; providerView?: boolean }) {
  const { t } = useTranslation();
  const categories = providerView ? ROW_CATEGORIES.filter((category) => category === 'new_consultation' || category === 'follow_up') : ROW_CATEGORIES;
  return (
    <ul aria-label={t('visitCategory.legend')} className={cn('flex flex-wrap items-center gap-x-ds-4 gap-y-ds-1 text-sm text-text-secondary', className)}>
      {categories.map((category) => (
        <li key={category} className="flex items-center gap-ds-1">
          <span aria-hidden="true" className={cn('h-3 w-3 shrink-0 rounded-full', CATEGORY_TONE[category].dot)} />
          {providerView && category === 'new_consultation' ? t('visitCategory.new_visit') : t(`visitCategory.category.${category}`)}
        </li>
      ))}
    </ul>
  );
}

export default VisitCategoryBadge;
