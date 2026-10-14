import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { cn } from './cn';
import { Button } from './Button';

export interface PaginationProps {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
  siblings?: number;
  className?: string;
}

// Builds [1, '…', 4, 5, 6, '…', 20]-style windows.
export const pageWindow = (page: number, pageCount: number, siblings = 1): Array<number | 'gap'> => {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const start = Math.max(2, page - siblings);
  const end = Math.min(pageCount - 1, page + siblings);
  const items: Array<number | 'gap'> = [1];
  if (start > 2) items.push('gap');
  for (let p = start; p <= end; p++) items.push(p);
  if (end < pageCount - 1) items.push('gap');
  items.push(pageCount);
  return items;
};

// Numbered pagination with mirrored chevrons (reference: .pagination-*).
export const Pagination = ({ page, pageCount, onChange, siblings = 1, className = '' }: PaginationProps) => {
  const { t } = useTranslation();
  if (pageCount <= 1) return null;
  const go = (p: number) => () => onChange(Math.min(Math.max(1, p), pageCount));
  const mirrored = 'rtl:rotate-180 h-4 w-4';

  return (
    <nav aria-label={t('common.page_of', { page, pageCount })} className={cn('flex justify-center py-ds-2', className)}>
      <ul className="flex flex-wrap items-center justify-center gap-ds-1">
        <li>
          <Button variant="ghost" size="sm" iconOnly aria-label={t('common.first_page')} onClick={go(1)} disabled={page === 1}>
            <ChevronsLeft className={mirrored} aria-hidden="true" />
          </Button>
        </li>
        <li>
          <Button variant="ghost" size="sm" iconOnly aria-label={t('common.previous')} onClick={go(page - 1)} disabled={page === 1}>
            <ChevronLeft className={mirrored} aria-hidden="true" />
          </Button>
        </li>
        {pageWindow(page, pageCount, siblings).map((item, i) =>
          item === 'gap' ? (
            <li key={`gap-${i}`} className="inline-flex h-9 min-w-8 select-none items-center justify-center text-text-secondary" aria-hidden="true">
              …
            </li>
          ) : (
            <li key={item}>
              <Button
                variant="secondary"
                size="sm"
                onClick={go(item)}
                aria-current={item === page ? 'page' : undefined}
                className={cn('min-w-9', item === page && 'border-primary bg-primary-light text-primary-strong hover:bg-primary-light')}
              >
                {item}
              </Button>
            </li>
          )
        )}
        <li>
          <Button variant="ghost" size="sm" iconOnly aria-label={t('common.next')} onClick={go(page + 1)} disabled={page === pageCount}>
            <ChevronRight className={mirrored} aria-hidden="true" />
          </Button>
        </li>
        <li>
          <Button variant="ghost" size="sm" iconOnly aria-label={t('common.last_page')} onClick={go(pageCount)} disabled={page === pageCount}>
            <ChevronsRight className={mirrored} aria-hidden="true" />
          </Button>
        </li>
      </ul>
    </nav>
  );
};
