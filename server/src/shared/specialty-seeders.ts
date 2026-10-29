import { logger } from '../config/logger';

/**
 * 038 (MVP v1.34 §27.1 DM3): a specialty module inserts its starter content (catalogue entries, services) for every
 * organisation that holds its specialty. The module registers a seeder here; the specialty module runs the seeders of the
 * slugs an organisation holds — after the console changes them, after provisioning and at boot — so the specialty module
 * imports no specialty module (the same one-way seam as the clinical hooks). Seeders must be insert-only and idempotent.
 * 053 (MVP v1.51 §28 RX13): several modules may seed one slug (the drug list registers itself for every dental slug), and one
 * seeder registered for several slugs runs once per organisation.
 */
export type SpecialtySeeder = (organizationId: string) => Promise<void>;

const seeders = new Map<string, SpecialtySeeder[]>();

/** Adds a seeder of one specialty slug. Returns a function that removes it again. */
export const registerSpecialtySeeder = (slug: string, seeder: SpecialtySeeder): (() => void) => {
  const list = seeders.get(slug) ?? [];
  if (!list.includes(seeder)) seeders.set(slug, [...list, seeder]);
  return () => {
    const current = seeders.get(slug) ?? [];
    const rest = current.filter((s) => s !== seeder);
    if (rest.length > 0) seeders.set(slug, rest);
    else seeders.delete(slug);
  };
};

/** Runs the seeders of the given slugs for one organisation, each once; a failing seeder is logged and never stops the caller. */
export const runSpecialtySeeders = async (organizationId: string, slugs: readonly string[]): Promise<void> => {
  const ran = new Set<SpecialtySeeder>();
  for (const slug of new Set(slugs)) {
    for (const seeder of seeders.get(slug) ?? []) {
      if (ran.has(seeder)) continue;
      ran.add(seeder);
      try {
        await seeder(organizationId);
      } catch (err) {
        logger.error('specialty seeder failed', { slug, organization_id: organizationId, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }
};
