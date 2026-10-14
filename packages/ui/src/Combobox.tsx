import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from './cn';
import { Input } from './Input';

const DEBOUNCE_MS = 250;

export interface ComboboxProps<T> {
  name: string;
  label: string;
  labelHidden?: boolean;
  placeholder?: string;
  /** Debounced 250 ms; a response that is no longer the latest is dropped. */
  loadOptions: (query: string) => Promise<T[]>;
  getKey: (item: T) => string;
  renderOption: (item: T, active: boolean) => ReactNode;
  /** The query is cleared afterwards. */
  onSelect: (item: T) => void;
  /** Default 1; 0 loads on focus (e.g. a most-used list). */
  minChars?: number;
  /** Last option of the list, e.g. *Add "…" as free text*. */
  footer?: (query: string) => { label: string; onSelect: () => void } | null;
  emptyLabel?: string;
  loadingLabel?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * 017 research R7: search-as-you-type picker (WAI-ARIA combobox with a listbox popup). Generalised from the header
 * patient search: the options come from an async `loadOptions`, the caller renders them.
 */
export function Combobox<T>({
  name, label, labelHidden, placeholder, loadOptions, getKey, renderOption, onSelect, minChars = 1, footer,
  emptyLabel, loadingLabel, disabled, className,
}: ComboboxProps<T>) {
  const { t } = useTranslation();
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const requestSeq = useRef(0);
  const loadRef = useRef(loadOptions);
  useEffect(() => {
    loadRef.current = loadOptions;
  });

  const [query, setQuery] = useState('');
  const [items, setItems] = useState<T[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const term = query.trim();
  const eligible = open && term.length >= minChars;

  useEffect(() => {
    if (!eligible) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    // An empty query (the most-used list) loads at once; typing waits for a pause.
    const timer = setTimeout(() => {
      loadRef
        .current(term)
        .then((found) => {
          if (seq !== requestSeq.current) return;
          setItems(found);
          setActive(0);
        })
        .catch(() => {
          if (seq === requestSeq.current) setItems([]);
        })
        .finally(() => {
          if (seq === requestSeq.current) setLoading(false);
        });
    }, term === '' ? 0 : DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [term, eligible]);

  useEffect(() => {
    const onPointer = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, []);

  const extra = footer && term !== '' ? footer(term) : null;
  const results = eligible ? items : null;
  const optionCount = (results?.length ?? 0) + (extra ? 1 : 0);
  const expanded = eligible && (results !== null || loading);
  const lastIndex = optionCount - 1;
  const optionId = (index: number) => `${listId}-${index}`;

  const reset = () => {
    requestSeq.current++; // anything still in flight is stale
    setQuery('');
    setItems(null);
    setLoading(false);
    setOpen(false);
  };

  const choose = (index: number) => {
    if (results && index < results.length) {
      onSelect(results[index]);
      reset();
    } else if (extra) {
      extra.onSelect();
      reset();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (expanded) setOpen(false);
      else if (query) reset();
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (optionCount === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % optionCount);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i - 1 + optionCount) % optionCount);
    } else if (expanded && e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (expanded && e.key === 'End') {
      e.preventDefault();
      setActive(lastIndex);
    } else if (expanded && e.key === 'Enter') {
      e.preventDefault();
      choose(Math.min(active, lastIndex));
    }
  };

  const optionClass = (index: number) =>
    cn('cursor-pointer px-ds-4 py-ds-2 text-start text-md text-text', index === active && 'bg-primary-light');

  return (
    <div ref={rootRef} className={cn('relative w-full', className)}>
      <Input
        name={name}
        type="text"
        role="combobox"
        autoComplete="off"
        label={labelHidden ? undefined : label}
        aria-label={labelHidden ? label : undefined}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && optionCount > 0 ? optionId(Math.min(active, lastIndex)) : undefined}
        placeholder={placeholder}
        value={query}
        disabled={disabled}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      <span className="sr-only" role="status" aria-live="polite">
        {expanded && !loading && results ? t('combobox.results', { count: optionCount }) : ''}
      </span>
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="absolute inset-x-0 top-full z-30 mt-ds-1 max-h-[320px] overflow-y-auto rounded-md border border-border bg-surface py-ds-1 shadow-md"
        >
          {results === null || (loading && results.length === 0 && !extra) ? (
            <li role="presentation" className="px-ds-4 py-ds-3 text-sm text-text-secondary">
              {loadingLabel ?? t('combobox.loading')}
            </li>
          ) : (
            <>
              {results.map((item, index) => (
                <li
                  key={getKey(item)}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  className={optionClass(index)}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(index)}
                >
                  {renderOption(item, index === active)}
                </li>
              ))}
              {results.length === 0 && !extra && (
                <li role="presentation" className="px-ds-4 py-ds-3 text-sm text-text-secondary">
                  {emptyLabel ?? t('combobox.no_results')}
                </li>
              )}
              {extra && (
                <li
                  id={optionId(results.length)}
                  role="option"
                  aria-selected={active === results.length}
                  className={cn(optionClass(results.length), 'border-t border-border font-medium text-primary')}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(results.length)}
                  onClick={() => choose(results.length)}
                >
                  {extra.label}
                </li>
              )}
            </>
          )}
        </ul>
      )}
    </div>
  );
}
