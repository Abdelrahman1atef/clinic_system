import type { NamePair } from '../utils/names';
import { cn } from './ui';

/**
 * 021 smoke walk 1: the other language's name under the main one. Only the name itself carries its direction (an inline
 * span), so the line keeps the page's alignment — an Arabic name in the English interface sits under the English one
 * instead of at the far end of the column.
 */
export function SecondName({ names, className }: { names: NamePair; className?: string }) {
  if (!names.secondary) return null;
  return (
    <p className={cn('text-md text-text-secondary', className)}>
      <span lang={names.secondaryLang} dir={names.secondaryLang === 'ar' ? 'rtl' : 'ltr'}>
        {names.secondary}
      </span>
    </p>
  );
}

export default SecondName;
