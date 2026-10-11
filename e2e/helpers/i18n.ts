// 026 (US6, R24): looks up real strings from the shipped locale files instead of hard-coding English text, so a
// copy change never silently desyncs the spec from the app, and the Arabic pass can ask for the exact same keys.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type Lang = 'en' | 'ar';

const here = path.dirname(fileURLToPath(import.meta.url));
const localesDir = path.resolve(here, '..', '..', 'client', 'public', 'locales');

const cache = new Map<string, Record<string, unknown>>();

function catalogue(lang: Lang): Record<string, unknown> {
  const cached = cache.get(lang);
  if (cached) return cached;
  const file = path.join(localesDir, lang, 'translation.json');
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  cache.set(lang, parsed);
  return parsed;
}

/** Dotted-path lookup (`t('en', 'login.sign_in')`) with `{{var}}` interpolation, mirroring i18next's basics. */
export function t(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  const parts = key.split('.');
  let node: unknown = catalogue(lang);
  for (const part of parts) {
    if (typeof node !== 'object' || node === null) break;
    node = (node as Record<string, unknown>)[part];
  }
  if (typeof node !== 'string') {
    throw new Error(`e2e helpers/i18n: missing key "${key}" in ${lang}/translation.json`);
  }
  if (!vars) return node;
  return node.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(vars[name] ?? ''));
}
