import fs from 'node:fs';
import path from 'node:path';
import { KIT_I18N_KEYS } from '../src/i18n-keys';

/**
 * 027 (FR-040, FR-041, T024): the design-system and architecture checks every front-end app runs against itself —
 * extracted from the clinic app's tests so the operator console (and the public site, 029) are held to the same rules.
 * Each check takes the app's source root and RETURNS the offenders (empty = clean); the app's own test asserts it.
 */

const walk = (dir: string, extensions: RegExp, skip: (name: string) => boolean = () => false): string[] =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return skip(entry.name) ? [] : walk(full, extensions, skip);
        return extensions.test(entry.name) ? [full] : [];
      })
    : [];

const relativeTo = (root: string, file: string): string => path.relative(root, file).replace(/\\/g, '/');
const read = (file: string): string => fs.readFileSync(file, 'utf8');

// ---- raw tags (constitution IV) ----------------------------------------------------------------------------------

const RAW_TAGS = /<(input|select|textarea|button)[\s>]/g;

/**
 * Raw form controls and buttons are forbidden in the app's pages, layout and components — only the shared kit may
 * render them. `scanned` lets a test assert the check really looked at files.
 */
export const checkNoRawTags = (srcRoot: string, folders: readonly string[] = ['pages', 'layout', 'components'], extensions: RegExp = /\.tsx$/) => {
  const files = folders
    .flatMap((folder) => walk(path.join(srcRoot, folder), extensions))
    // components/ui/ in an app is only the re-export shim of the kit.
    .filter((file) => !relativeTo(srcRoot, file).startsWith('components/ui/'));
  const offenders = files
    .map((file) => ({ file: relativeTo(srcRoot, file), hits: read(file).match(RAW_TAGS) ?? [] }))
    .filter((entry) => entry.hits.length > 0)
    .map((entry) => `${entry.file}: ${entry.hits.join(', ')}`);
  return { scanned: files.length, offenders };
};

// ---- tokens only (SC-003) -----------------------------------------------------------------------------------------

const PALETTE =
  /\b(bg|text|border|ring|from|to|via|fill|stroke|outline|divide|placeholder|accent|caret|decoration|shadow)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g;

/**
 * A raw hex colour is `#` plus exactly 3, 4, 6 or 8 hex digits - and a 3- or 4-digit run counts only when it is not all decimal, because `#249` is an issue
 * reference in a comment and `#224` was the same false positive before it (#224, #249). Six and eight digits are unambiguous: an issue number that long is not
 * written this way. `#123` and `#1234` are given up as colours, which is a cheap trade for not failing a build on a comment.
 */
export const RAW_HEX_COLOUR = /#(?:(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|(?![0-9]+\b)[0-9a-fA-F]{3,4}\b)/g;

const TOKEN_RULES: Array<{ name: string; re: RegExp }> = [
  { name: 'raw hex colour', re: RAW_HEX_COLOUR },
  { name: 'rgb()/rgba()', re: /\brgba?\(/g },
  { name: 'arbitrary colour value', re: /\b(bg|text|border|ring|shadow|outline|fill|stroke|from|to|via)-\[[^\]]*(#|rgb|hsl)[^\]]*\]/g },
  { name: 'arbitrary radius/shadow (use tokens)', re: /\b(rounded(-[a-z]+)?|shadow)-\[[^\]]+\]/g },
  { name: 'default palette class', re: PALETTE },
  { name: 'non-token surface colour (use bg-surface/bg-bg)', re: /\bbg-(white|black)\b/g },
  // 030 (constitution 1.4.3): white/black ignore the theme — text on a primary fill is text-on-primary.
  { name: 'non-token white/black (use text-on-primary, text-text, border-border …)', re: /\b(text|border|ring|fill|stroke|from|to|via|outline|divide)-(white|black)\b/g },
  { name: 'bare shadow (use shadow-xs…xl)', re: /(?<=[\s"'`])shadow(?=[\s"'`])/g },
];

/** Colours, radii and shadows must be tokens (arbitrary *sizes* such as w-[46px] are allowed). */
/** 031: `extensions` lets the public site scan its `.astro` files too. */
export const checkTokensOnly = (srcRoot: string, folders: readonly string[] = ['components', 'layout', 'pages'], extensions: RegExp = /\.tsx?$/) => {
  const files = folders.flatMap((folder) => walk(path.join(srcRoot, folder), extensions));
  const offenders: string[] = [];
  for (const file of files) {
    const content = read(file);
    for (const rule of TOKEN_RULES) {
      for (const match of content.matchAll(rule.re)) offenders.push(`${relativeTo(srcRoot, file)}: ${rule.name} → ${match[0]}`);
    }
  }
  return { scanned: files.length, offenders };
};

// ---- one API client (FR-015, FR-016) ------------------------------------------------------------------------------

export interface ApiClientOptions {
  /** The one file allowed to import axios, relative to the source root (default `api/client.ts`). */
  apiClient?: string;
  /** Extra backend-address patterns to forbid outside the client (default: localhost:5000 and /api/v1). */
  addressPattern?: RegExp;
  /** Folders to skip (default: `test`). */
  skip?: readonly string[];
}

export const checkAxiosOnlyInApiClient = (srcRoot: string, options: ApiClientOptions = {}) => {
  const { apiClient = 'api/client.ts', addressPattern = /localhost:5000|\/api\/v1/, skip = ['test'] } = options;
  const files = walk(srcRoot, /\.tsx?$/, (name) => skip.includes(name)).filter((file) => relativeTo(srcRoot, file) !== apiClient);
  return {
    scanned: files.length,
    axiosImports: files.filter((file) => /from ['"]axios['"]/.test(read(file))).map((file) => relativeTo(srcRoot, file)),
    hardCodedAddresses: files.filter((file) => addressPattern.test(read(file))).map((file) => relativeTo(srcRoot, file)),
    axiosDefaultsMutations: files.filter((file) => /axios\.defaults/.test(read(file))).map((file) => relativeTo(srcRoot, file)),
  };
};

// ---- locales (FR-042) ---------------------------------------------------------------------------------------------

const flatten = (obj: Record<string, unknown>, prefix = ''): string[] =>
  Object.entries(obj).flatMap(([key, value]) =>
    value && typeof value === 'object' ? flatten(value as Record<string, unknown>, `${prefix}${key}.`) : [`${prefix}${key}`]
  );

const valueAt = (obj: unknown, dotted: string): unknown =>
  dotted.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), obj);

const PLURAL = /^(.*)_(zero|one|two|few|many|other)$/;

/** Plural families (`key_one`, `key_other`) are compared by family, since English and Arabic need different forms. */
const catalogueOf = (keys: string[]) => {
  const all = new Set(keys);
  const families = new Map<string, Set<string>>();
  const plain = new Set<string>();
  for (const key of keys) {
    const match = PLURAL.exec(key);
    if (match && all.has(`${match[1]}_other`)) {
      if (!families.has(match[1])) families.set(match[1], new Set());
      families.get(match[1])!.add(match[2]);
    } else plain.add(key);
  }
  return { plain, families };
};

const loadNamespaces = (localesDir: string) => {
  const names = fs.readdirSync(path.join(localesDir, 'en')).filter((file) => file.endsWith('.json')).map((file) => file.replace(/\.json$/, ''));
  return names.map((name) => ({
    name,
    en: JSON.parse(read(path.join(localesDir, 'en', `${name}.json`))) as Record<string, unknown>,
    ar: JSON.parse(read(path.join(localesDir, 'ar', `${name}.json`))) as Record<string, unknown>,
  }));
};

/**
 * Every namespace file under `<localesDir>/{en,ar}/` has the same keys in both languages (plural families compared by
 * family), each language has every plural form it needs, and no value is empty.
 */
export const checkLocaleParity = (localesDir: string) => {
  const issues: string[] = [];
  for (const { name, en, ar } of loadNamespaces(localesDir)) {
    const enKeys = flatten(en);
    const arKeys = flatten(ar);
    const enCatalogue = catalogueOf(enKeys);
    const arCatalogue = catalogueOf(arKeys);
    for (const key of enCatalogue.plain) if (!arCatalogue.plain.has(key)) issues.push(`${name}: "${key}" missing in ar`);
    for (const key of arCatalogue.plain) if (!enCatalogue.plain.has(key)) issues.push(`${name}: "${key}" missing in en`);
    for (const key of enCatalogue.families.keys()) if (!arCatalogue.families.has(key)) issues.push(`${name}: plural "${key}" missing in ar`);
    for (const key of arCatalogue.families.keys()) if (!enCatalogue.families.has(key)) issues.push(`${name}: plural "${key}" missing in en`);
    for (const [language, families] of [['en', enCatalogue.families], ['ar', arCatalogue.families]] as const) {
      for (const [base, forms] of families) {
        const needed = new Intl.PluralRules(language, { type: base.endsWith('_ordinal') ? 'ordinal' : 'cardinal' }).resolvedOptions().pluralCategories;
        for (const form of needed) if (!forms.has(form)) issues.push(`${name}: ${language} "${base}_${form}" missing`);
      }
    }
    for (const [language, catalogue, keys] of [['en', en, enKeys], ['ar', ar, arKeys]] as const) {
      for (const key of keys) {
        const value = valueAt(catalogue, key);
        if (typeof value !== 'string' || !value.trim()) issues.push(`${name}: ${language} "${key}" is empty`);
      }
    }
  }
  return issues;
};

/** Every key the kit reads (`KIT_I18N_KEYS`) exists in both languages of the app's `translation` namespace. */
export const checkKitKeys = (localesDir: string): string[] => {
  const missing: string[] = [];
  for (const language of ['en', 'ar'] as const) {
    const catalogue = JSON.parse(read(path.join(localesDir, language, 'translation.json'))) as Record<string, unknown>;
    for (const key of KIT_I18N_KEYS) {
      const value = valueAt(catalogue, key);
      if (typeof value !== 'string' || !value.trim()) missing.push(`${language}: ${key}`);
    }
  }
  return missing;
};

// ---- theme before first paint (030 FR-015, FR-017) -----------------------------------------------------------------

/**
 * The app's index.html loads `/theme-init.js` as the first script of <head>, before any stylesheet or module script, as a
 * classic (blocking) same-origin script, and holds no inline script (the CSP allows none).
 */
export const checkThemeInitFirst = (indexHtmlPath: string): string[] => {
  const html = read(indexHtmlPath);
  const head = /<head>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? '';
  const issues: string[] = [];
  const tags = [...head.matchAll(/<(script|link)\b[^>]*>/gi)].map((m) => m[0]);
  const first = tags.find((tag) => /^<script/i.test(tag) || /rel=["']stylesheet["']/i.test(tag));
  if (!first || !/^<script\s+src=["']\/theme-init\.js["']\s*>$/i.test(first)) issues.push(`first script/stylesheet in <head> is not <script src="/theme-init.js">: ${first ?? 'none'}`);
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\bsrc=/.test(match[1]) && match[2].trim()) issues.push('inline <script> found');
  }
  return issues;
};

// ---- Gregorian dates (audit 2026-10-19, A13-03) -----------------------------------------------------------------------

const DATE_CALL = /\.(toLocaleDateString|toLocaleTimeString|toLocaleString)\(|\bDateTimeFormat\(/;
const BARE_SAUDI_LOCALE = /(['"`])ar-SA\1/;
const BROWSER_LOCALE_DATE = /\.(toLocaleDateString|toLocaleTimeString)\(\s*\)|new Date\([^)]*\)\.toLocaleString\(\s*\)/;
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*)/;

/**
 * Audit 2026-10-19 (A13-03): a date formatted with a bare `ar-SA` locale takes Saudi Arabia's CLDR calendar — Umm al-Qura
 * (Hijri) in many browsers — and one formatted with no locale takes the browser's. Dates go through `dateLocale(language)`
 * (`@clinic/ui/date-locale`, Gregorian in Arabic). In a file that formats dates, every line with a bare `ar-SA` literal
 * (other than an `Intl.NumberFormat(` line — numbers keep their locale) and every date formatted with the browser's
 * locale is an offender (`file:line`).
 */
export const checkGregorianDates = (srcRoot: string, skip: readonly string[] = ['test']) => {
  const files = walk(srcRoot, /\.tsx?$/, (name) => skip.includes(name));
  const offenders: string[] = [];
  for (const file of files) {
    const text = read(file);
    if (!DATE_CALL.test(text)) continue;
    text.split(/\r?\n/).forEach((line, index) => {
      if (COMMENT_LINE.test(line)) return;
      const bareSaudi = BARE_SAUDI_LOCALE.test(line) && !/NumberFormat\(/.test(line);
      if (bareSaudi || BROWSER_LOCALE_DATE.test(line)) offenders.push(`${relativeTo(srcRoot, file)}:${index + 1}`);
    });
  }
  return { scanned: files.length, offenders };
};
