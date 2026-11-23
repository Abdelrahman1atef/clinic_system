import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as catalogApi from '../../../api/clinical-catalog';
import type * as encountersApi from '../../../api/encounters';
import { Badge, Checkbox } from '../../ui';

const PAGE = 100;
const MAX_PAGES = 20;

/** The organisation's active entries of one kind, every page (cached for the session: the catalogue changes rarely). */
const cache = new Map<encountersApi.FindingKind, Promise<catalogApi.CatalogItem[]>>();
const loadAll = (kind: encountersApi.FindingKind): Promise<catalogApi.CatalogItem[]> => {
  const known = cache.get(kind);
  if (known) return known;
  const run = (async () => {
    const out: catalogApi.CatalogItem[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const result = await catalogApi.list({ kind, page, limit: PAGE });
      if (!result || !Array.isArray(result.items)) break;
      out.push(...result.items);
      if (result.items.length < PAGE || out.length >= result.total) break;
    }
    return out;
  })();
  cache.set(kind, run);
  run.catch(() => cache.delete(kind));
  return run;
};

export interface CatalogChecklistProps {
  /** The kinds listed, in this order. */
  kinds: readonly encountersApi.FindingKind[];
  /** Whether an entry is already on the visit (shown ticked). */
  onThisVisit: (item: catalogApi.CatalogItem) => boolean;
  /** Adds the entry to the visit. */
  onPick: (item: catalogApi.CatalogItem) => Promise<void>;
}

/**
 * Owner's request 2026-11-23 (visit, *Signs and symptoms* and *Diagnosis*): every entry of the catalogue is shown, so the doctor
 * chooses from the whole list instead of typing to find it. Ticking an entry adds it to the visit; an entry already on the visit
 * is ticked. The search box above stays for a quick find and for free text.
 */
export function CatalogChecklist({ kinds, onThisVisit, onPick }: CatalogChecklistProps) {
  const { t, i18n } = useTranslation();
  const [lists, setLists] = useState<Partial<Record<encountersApi.FindingKind, catalogApi.CatalogItem[]>>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const key = kinds.join('|');

  useEffect(() => {
    let current = true;
    for (const kind of kinds) {
      loadAll(kind).then(
        (items) => current && setLists((previous) => ({ ...previous, [kind]: items })),
        () => current && setLists((previous) => ({ ...previous, [kind]: [] })),
      );
    }
    return () => {
      current = false;
    };
    // `key` stands for `kinds` (a new array on every render of the parent).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const groups = useMemo(() => kinds.map((kind) => ({ kind, items: lists[kind] ?? [] })).filter((group) => group.items.length > 0), [kinds, lists]);
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);
  if (count === 0) return null;

  const pick = async (item: catalogApi.CatalogItem) => {
    setBusy((previous) => new Set(previous).add(item.id));
    try {
      await onPick(item);
    } finally {
      setBusy((previous) => {
        const next = new Set(previous);
        next.delete(item.id);
        return next;
      });
    }
  };

  return (
    <section aria-label={t('encounter.findings.full_list', { count })} data-testid="catalog-checklist" className="space-y-ds-2">
      <h3 className="text-sm font-semibold text-text-secondary">{t('encounter.findings.full_list', { count })}</h3>
      <div className="max-h-72 space-y-ds-3 overflow-y-auto rounded-md border border-border p-ds-3">
        {groups.map(({ kind, items }) => (
          <div key={kind} role="group" aria-label={t(`encounter.findings.groups.${kind}`)}>
            {groups.length > 1 && <h4 className="mb-ds-1 text-sm font-semibold text-text-secondary">{t(`encounter.findings.groups.${kind}`)}</h4>}
            <ul className="space-y-ds-1">
              {items.map((item) => {
                const ticked = onThisVisit(item);
                const arabic = i18n.language.startsWith('ar');
                const main = arabic && item.name_ar ? item.name_ar : item.name;
                const other = arabic ? (item.name_ar ? item.name : null) : item.name_ar || null;
                return (
                  <li key={item.id}>
                    <Checkbox
                      name={`catalog_${item.id}`}
                      checked={ticked}
                      disabled={ticked || busy.has(item.id)}
                      onChange={() => void pick(item)}
                      label={
                        <span className="flex flex-wrap items-center gap-ds-2">
                          {item.code && <Badge variant="secondary"><span dir="ltr">{item.code}</span></Badge>}
                          <span>{main}</span>
                          {other && <span className="text-sm text-text-secondary">{other}</span>}
                        </span>
                      }
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
