// 026 (US6, R24): looks up real strings from the shipped locale files instead of hard-coding English text, so a
// copy change never silently desyncs the spec from the app, and the Arabic pass can ask for the exact same keys.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type Lang = 'en' | 'ar';

const here = path.dirname(fileURLToPath(import.meta.url));
const localesDir = path.resolve(here, '..', '..', 'client', 'public', 'locales');

// The API's own strings (e-mails, error messages) live with the server, not in the client bundle.
const serverLocalesDir = path.resolve(here, '..', '..', 'server', 'src', 'config', 'locales');

const cache = new Map<string, Record<string, unknown>>();

function catalogue(lang: Lang, dir: string = localesDir): Record<string, unknown> {
  const file = path.join(dir, lang, 'translation.json');
  const cached = cache.get(file);
  if (cached) return cached;
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  cache.set(file, parsed);
  return parsed;
}

function lookup(lang: Lang, dir: string, source: string, key: string, vars?: Record<string, string | number>): string {
  const parts = key.split('.');
  let node: unknown = catalogue(lang, dir);
  for (const part of parts) {
    if (typeof node !== 'object' || node === null) break;
    node = (node as Record<string, unknown>)[part];
  }
  if (typeof node !== 'string') {
    throw new Error(`e2e helpers/i18n: missing key "${key}" in ${source}/${lang}/translation.json`);
  }
  if (!vars) return node;
  return node.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(vars[name] ?? ''));
}

/** Dotted-path lookup (`t('en', 'login.sign_in')`) with `{{var}}` interpolation, mirroring i18next's basics. */
export function t(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  return lookup(lang, localesDir, 'client', key, vars);
}

/** The same lookup in the server's catalogue: what the API itself says (the sign-up e-mail subject, error messages). */
export function serverT(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  return lookup(lang, serverLocalesDir, 'server', key, vars);
}
