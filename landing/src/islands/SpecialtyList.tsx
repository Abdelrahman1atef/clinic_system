import { Button } from '@clinic/ui';
import { nameOf, specialties, type Lang, type Snapshot, type Specialty } from '../data/site';
import { StatusChip } from './StatusChip';

/** 031 (LANDING §5 S2 *Browse all specialties*): every specialty, sub-specialties under their parent, each with its status. */
export function SpecialtyList({ lang, snapshot, onSelect }: { lang: Lang; snapshot: Snapshot; onSelect: (specialty: Specialty) => void }) {
  const all = specialties(snapshot);
  const roots = all.filter((s) => !s.parent || !all.some((p) => p.slug === s.parent));
  const childrenOf = (slug: string) => all.filter((s) => s.parent === slug);
  const item = (s: Specialty, nested = false) => (
    <li key={s.slug}>
      <Button variant="ghost" className={nested ? 'w-full justify-between ps-ds-6' : 'w-full justify-between font-semibold'} onClick={() => onSelect(s)}>
        <span>{nameOf(s, lang)}</span>
        <StatusChip status={s.status} lang={lang} />
      </Button>
    </li>
  );
  return (
    <ul className="divide-y divide-border rounded-md border border-border bg-surface">
      {roots.map((root) => (
        <li key={root.slug} className="p-ds-2">
          <ul>
            {item(root)}
            {childrenOf(root.slug).map((child) => item(child, true))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export default SpecialtyList;
