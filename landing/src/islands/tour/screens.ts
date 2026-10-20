import manifest from '../../data/screens.json';

/**
 * 033 (MVP v1.28 G31; LANDING §5 S7): the tour's real screenshots — captured from the fictional demo clinic and encoded
 * by `scripts/encode-screens.mjs` into `public/screens/`, listed in `src/data/screens.json`. A step without a capture in
 * the page's language falls back to the other language, then to the drawn screen.
 */
export type Device = 'desktop' | 'phone';

export interface ScreenFile {
  src: string;
  width: number;
  height: number;
  format: 'avif' | 'webp';
}

export interface ScreenEntry {
  width: number;
  height: number;
  files: ScreenFile[];
}

export interface ScreenManifest {
  generated_at: string | null;
  git_sha: string | null;
  steps: Record<string, Partial<Record<'ar' | 'en', Partial<Record<Device, ScreenEntry>>>>>;
}

export interface ScreenSet {
  /** The capture's language (may differ from the page's when only the other one exists). */
  lang: 'ar' | 'en';
  desktop: ScreenEntry | null;
  phone: ScreenEntry | null;
}

const data = manifest as ScreenManifest;

/** The screenshots of a step in the page's language, else the other language, else none. */
export const screensFor = (step: string, lang: 'ar' | 'en', source: ScreenManifest = data): ScreenSet | null => {
  const byLang = source.steps[step];
  if (!byLang) return null;
  for (const l of [lang, lang === 'ar' ? 'en' : 'ar'] as const) {
    const set = byLang[l];
    if (set?.desktop || set?.phone) return { lang: l, desktop: set.desktop ?? null, phone: set.phone ?? null };
  }
  return null;
};

/** A `srcset` value for one format of an entry (`/screens/x.640.avif 640w, …`). */
export const srcsetOf = (entry: ScreenEntry, format: ScreenFile['format']): string =>
  entry.files.filter((f) => f.format === format).map((f) => `${f.src} ${f.width}w`).join(', ');

/** The fallback image: the widest WebP of an entry. */
export const fallbackOf = (entry: ScreenEntry): ScreenFile | undefined =>
  entry.files.filter((f) => f.format === 'webp').sort((a, b) => b.width - a.width)[0];
