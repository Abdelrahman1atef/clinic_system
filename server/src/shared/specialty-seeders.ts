import { logger } from '../config/logger';

/**
 * 038 (MVP v1.34 §27.1 DM3): a specialty module inserts its starter content (catalogue entries, services) for every
 * organisation that holds its specialty. The module registers a seeder here; the specialty module runs the seeders of the
 * slugs an organisation holds — after the console changes them, after provisioning and at boot — so the specialty module
 * imports no specialty module (the same one-way seam as the clinical hooks). Seeders must be insert-only and idempotent.
 */
export type SpecialtySeeder = (organizationId: string) => Promise<void>;

const seeders = new Map<string, SpecialtySeeder>();

/** Adds (or replaces) the seeder of one specialty slug. Returns a function that removes it again. */
export const registerSpecialtySeeder = (slug: string, seeder: SpecialtySeeder): (() => void) => {
  seeders.set(slug, seeder);
  return () => {
    if (seeders.get(slug) === seeder) seeders.delete(slug);
  };
};

/** Runs the seeders of the given slugs for one organisation; a failing seeder is logged and never stops the caller. */
export const runSpecialtySeeders = async (organizationId: string, slugs: readonly string[]): Promise<void> => {
  for (const slug of new Set(slugs)) {
    const seeder = seeders.get(slug);
    if (!seeder) continue;
    try {
      await seeder(organizationId);
    } catch (err) {
      logger.error('specialty seeder failed', { slug, organization_id: organizationId, error: err instanceof Error ? err.message : String(err) });
    }
  }
};
