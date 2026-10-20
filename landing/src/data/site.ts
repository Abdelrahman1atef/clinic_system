/**
 * 031 (MVP v1.26 §26 G14, G24; LANDING §6): typed access to the build-time snapshot of the public registry and plans.
 * Statuses decide the screens and chips (LANDING §6.2); *declined* never reaches the snapshot.
 */
import snapshot from './snapshot.json';

export type SpecialtyStatus = 'requested' | 'planned' | 'in_development' | 'beta' | 'partial' | 'available';
export type Lang = 'ar' | 'en';

export interface CoverageItem {
  text: string;
  text_ar: string;
  included: boolean;
}

export interface Specialty {
  slug: string;
  name: string;
  name_ar: string;
  status: SpecialtyStatus;
  parent: string | null;
  children: string[];
  summary: string;
  summary_ar: string;
  coverage: CoverageItem[];
  is_featured: boolean;
  sort_order: number;
  request_count: number | null;
}

export interface Region {
  slug: string;
  name: string;
  name_ar: string;
  anchor_key: string | null;
  parent: string | null;
  sort_order: number;
  specialties: string[];
}

export interface Plan {
  code: string;
  name: string;
  name_ar: string;
  price_monthly: string;
  price_yearly: string;
  currency: string;
  limits: Record<string, number | null>;
  module_keys: string[];
  sort_order: number;
}

export interface Snapshot {
  version: string;
  specialties: { regions: Region[]; specialties: Specialty[] };
  plans: { plans: Plan[] };
}

const data = snapshot as unknown as Snapshot;

/** 033 (LANDING §12): what the home journey needs of the snapshot — the registry only (no plans), kept small in its HTML. */
export const journeySnapshot = (source: Snapshot = data): Snapshot => ({ version: source.version, specialties: source.specialties, plans: { plans: [] } });

export const specialties = (source: Snapshot = data): Specialty[] => [...source.specialties.specialties].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

export const regions = (source: Snapshot = data): Region[] => [...source.specialties.regions].sort((a, b) => a.sort_order - b.sort_order);

export const plans = (source: Snapshot = data): Plan[] => [...source.plans.plans].sort((a, b) => a.sort_order - b.sort_order);

export const bySlug = (slug: string, source: Snapshot = data): Specialty | undefined => source.specialties.specialties.find((s) => s.slug === slug);

/** A specialty's own page exists for these statuses (LANDING §2 rule 5). */
export const PUBLISHED: readonly SpecialtyStatus[] = ['available', 'partial', 'beta'];

export const published = (source: Snapshot = data): Specialty[] => specialties(source).filter((s) => PUBLISHED.includes(s.status));

/** Sign-up offers only these (MVP §26 G21). */
export const SIGNUP_STATUSES: readonly SpecialtyStatus[] = ['available', 'partial'];

/** The specialties of a region and of every region below it, without repeats. */
export const specialtiesOfRegion = (slug: string, source: Snapshot = data): Specialty[] => {
  const all = regions(source);
  const below = (s: string): string[] => [s, ...all.filter((r) => r.parent === s).flatMap((r) => below(r.slug))];
  const slugs = new Set(below(slug).flatMap((s) => all.find((r) => r.slug === s)?.specialties ?? []));
  return specialties(source).filter((s) => slugs.has(s.slug));
};

/** The page address of a published specialty: Dentistry at `/dentistry/`, its sub-specialties below it. */
export const pagePath = (s: Specialty, lang: Lang): string => {
  const base = lang === 'en' ? '/en' : '';
  return s.parent ? `${base}/${s.parent}/${s.slug}/` : `${base}/${s.slug}/`;
};

export const nameOf = (s: { name: string; name_ar: string }, lang: Lang) => (lang === 'ar' ? s.name_ar : s.name);

export const snapshotVersion = () => data.version;
