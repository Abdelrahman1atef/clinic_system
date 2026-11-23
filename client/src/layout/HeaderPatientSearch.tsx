import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { List, Search, UserPlus } from 'lucide-react';
import * as patientsApi from '../api/patients';
import { usePermissions } from '../hooks/usePermissions';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Input, cn } from '../components/ui';
import { ImageAvatar } from '../components/ImageAvatar';
import { prefillFromSearch, recentPatients, rememberPatient, type RecentPatient, type RegisterPrefillState } from '../components/patients/searchHelpers';
import { Highlight } from '../components/patients/SearchHighlight';

const MIN_CHARS = 2;
const DEBOUNCE_MS = 250;

const displayName = (p: RecentPatient, lng: string) =>
  lng === 'ar' && p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}`.trim() : `${p.first_name} ${p.last_name}`;

/** A key press typed into a field is never taken as the search shortcut. */
const typingIn = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * 014 research R2 (audit P1, S002-1 / S008-4): find a patient from any page — name, patient number or phone in any
 * format — and open the profile. The existing quick search (active patients of the user's branch, at most 10).
 * Owner's request 2026-11-23 (a better search flow): `/` or Ctrl+K jumps here from any page; an empty box lists the
 * patients opened from a search this session; the dropdown says when it is still searching, marks the matched text,
 * offers *Show all results* (the patients list with the same text) and, when nothing matches, *Register new patient*
 * with the typed name or phone already filled in.
 */
export default function HeaderPatientSearch() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const { user } = useAuth();
  const navigate = useNavigate();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [answer, setAnswer] = useState<{ term: string; items: patientsApi.Patient[] } | null>(null);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const requestSeq = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const term = query.trim();
  const allowed = can('patients', 'read');

  useEffect(() => {
    if (term.length < MIN_CHARS) return;
    const seq = ++requestSeq.current;
    const timer = setTimeout(() => {
      patientsApi
        .search(term)
        .then((found) => {
          if (seq !== requestSeq.current) return; // a newer request owns the list
          setAnswer({ term, items: found });
          setActive(0);
        })
        .catch(() => {
          if (seq === requestSeq.current) setAnswer({ term, items: [] });
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [term]);

  // Close when focus or a click goes elsewhere.
  useEffect(() => {
    const onPointer = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, []);

  // `/` (outside a field) or Ctrl/Cmd+K anywhere puts the cursor in the search.
  useEffect(() => {
    if (!allowed) return;
    const onKey = (e: KeyboardEvent) => {
      const shortcut = (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typingIn(e.target)) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k');
      if (!shortcut) return;
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
      setOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [allowed]);

  if (!allowed) return null;

  const searching = term.length >= MIN_CHARS;
  // The last answer stays on screen while a newer one is on its way (no flicker); the line above says so.
  const results = searching ? (answer?.items ?? null) : null;
  const pending = searching && answer?.term !== term;
  const recents = term.length === 0 ? recentPatients(user?.id) : [];
  const items: RecentPatient[] = results ?? recents;
  const canRegister = can('patients', 'create');
  const noMatch = searching && !pending && results !== null && results.length === 0;
  const panelOpen = open && (term.length > 0 || recents.length > 0);

  const reset = () => {
    setQuery('');
    setAnswer(null);
    setOpen(false);
  };

  const openPatient = (p: RecentPatient) => {
    rememberPatient(user?.id, p);
    reset();
    navigate(`/patients/${p.id}`);
  };

  const showAll = () => {
    const q = term;
    reset();
    navigate('/patients', { state: { q } });
  };

  const register = () => {
    const state: RegisterPrefillState = { prefill: prefillFromSearch(term) };
    reset();
    navigate('/patients/new', { state });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (items.length === 0) {
      if (e.key === 'Enter' && noMatch && canRegister) {
        e.preventDefault();
        register();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      openPatient(items[Math.min(active, items.length - 1)]);
    }
  };

  const shownActive = Math.min(active, Math.max(items.length - 1, 0));

  return (
    <div ref={rootRef} className="relative w-full max-w-[360px]">
      <Search className="pointer-events-none absolute start-ds-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-text-faint" aria-hidden="true" />
      <Input
        ref={inputRef}
        name="header_patient_search"
        type="search"
        role="combobox"
        autoComplete="off"
        aria-label={t('header_search.label')}
        aria-autocomplete="list"
        aria-expanded={panelOpen}
        aria-controls={listId}
        aria-activedescendant={panelOpen && items.length > 0 ? `${listId}-${shownActive}` : undefined}
        aria-keyshortcuts="/ Control+K"
        placeholder={t('header_search.placeholder')}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="py-[7px] ps-ds-8 pe-ds-8"
      />
      {!query && (
        <kbd
          className="pointer-events-none absolute end-ds-3 top-1/2 -translate-y-1/2 rounded-sm border border-border bg-surface-subtle px-ds-1 text-[12px] leading-[1.4] text-text-faint"
          title={t('header_search.shortcut')}
          aria-hidden="true"
        >
          /
        </kbd>
      )}
      {panelOpen && (
        <div className="absolute inset-x-0 top-full z-30 mt-ds-1 overflow-hidden rounded-md border border-border bg-surface shadow-lg">
          {term.length > 0 && term.length < MIN_CHARS && <p className="px-ds-4 py-ds-3 text-sm text-text-secondary">{t('header_search.hint')}</p>}
          {term.length === 0 && recents.length > 0 && <p className="px-ds-4 pt-ds-2 text-[12px] font-semibold uppercase tracking-wide text-text-secondary">{t('header_search.recent')}</p>}
          {pending && (
            <p className="px-ds-4 pt-ds-2 text-sm text-text-secondary" role="status">
              {t('header_search.searching')}
            </p>
          )}
          {items.length > 0 && (
            <ul id={listId} role="listbox" aria-label={t(results ? 'header_search.results' : 'header_search.recent')} className={cn('max-h-[320px] overflow-y-auto py-ds-1', pending && 'opacity-60')}>
              {items.map((p, index) => {
                const full = results ? (p as patientsApi.Patient) : null;
                return (
                  <li key={p.id} id={`${listId}-${index}`} role="option" aria-selected={index === shownActive}>
                    <Button
                      variant="ghost"
                      tabIndex={-1}
                      className={cn('w-full items-start gap-ds-3 rounded-none px-ds-4 py-ds-2 text-start font-normal', index === shownActive && 'bg-table-header text-text')}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => openPatient(p)}
                    >
                      <ImageAvatar size="sm" name={displayName(p, i18n.language)} gender={p.gender} src={p.photo_url} />
                      <span className="flex min-w-0 flex-col">
                        <span className="flex w-full items-center gap-ds-2">
                          <span className="font-medium text-text">
                            <Highlight text={displayName(p, i18n.language)} term={term} />
                          </span>
                          {typeof full?.age === 'number' && <span className="text-sm text-text-secondary">{t('search.age_years', { age: full.age })}</span>}
                          {full?.no_show_flag && <Badge variant="danger">{t('appointments.no_show_warning')}</Badge>}
                        </span>
                        <span className="flex flex-wrap gap-x-ds-2 text-sm text-text-secondary tabular-nums" dir="ltr">
                          <span>
                            <Highlight text={p.patient_number} term={term} /> · <Highlight text={p.phone} term={term} />
                          </span>
                          {full?.national_id && <span>{t('hub.header.national_id', { value: full.national_id })}</span>}
                        </span>
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {noMatch && <p className="px-ds-4 py-ds-3 text-sm text-text-secondary">{t('header_search.none')}</p>}
          {searching && results !== null && (canRegister || !noMatch) && (
            <div className="flex flex-wrap items-center justify-end gap-ds-2 border-t border-border bg-surface-subtle px-ds-3 py-ds-2">
              {canRegister && (
                <Button size="sm" variant={noMatch ? 'primary' : 'ghost'} onClick={register}>
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  {t('header_search.register')}
                </Button>
              )}
              {!noMatch && (
                <Button size="sm" variant="secondary" onClick={showAll}>
                  <List className="h-4 w-4" aria-hidden="true" />
                  {t('header_search.show_all')}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
