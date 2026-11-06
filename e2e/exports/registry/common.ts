import type { Lang } from '../lib/spec';

/** The clinic of the fixtures and the person at the printer: what every footer and letterhead must name. */
export const CLINIC = { en: 'Smile Clinic', ar: 'عيادة الابتسامة' } satisfies Record<Lang, string>;
export const PRINTING_USER = { en: 'Dina Doctor', ar: 'دينا' } satisfies Record<Lang, string>;

/** The same needles in both languages (a bilingual document prints both whatever language it is built for). */
export const both = (...needles: string[]): Record<Lang, string[]> => ({ en: needles, ar: needles });
