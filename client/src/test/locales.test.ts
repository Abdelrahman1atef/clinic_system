import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import en from '../../public/locales/en/translation.json';
import ar from '../../public/locales/ar/translation.json';
import { checkKitKeys, checkLocaleParity } from '@clinic/ui/test-kit';

// 026 (R29, T074): every namespace file under `public/locales/{en,ar}/` — not just `translation.json` — is
// checked for parity below (same keys; an array's length is just another key, `steps.0`..`steps.3`, so a
// missing or extra step is caught the same way a missing key would be).
const localesRoot = path.resolve(__dirname, '../../public/locales');
const namespaceNames = fs.readdirSync(path.join(localesRoot, 'en')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
const namespaceCatalogues: Record<string, { en: unknown; ar: unknown }> = {};
for (const ns of namespaceNames) {
  namespaceCatalogues[ns] = {
    en: JSON.parse(fs.readFileSync(path.join(localesRoot, 'en', `${ns}.json`), 'utf8')),
    ar: JSON.parse(fs.readFileSync(path.join(localesRoot, 'ar', `${ns}.json`), 'utf8')),
  };
}

const flatten = (obj: Record<string, unknown>, prefix = ''): string[] =>
  Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flatten(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]
  );

const srcDir = path.resolve(__dirname, '..');
const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });

/**
 * i18next plural keys (`key_one`, `key_other`; ordinals `key_ordinal_one`): a family is a base with its `_other` form.
 * Each language needs the forms its plural rules use (Intl.PluralRules — English one/other, Arabic
 * zero/one/two/few/many/other), so the two catalogues are compared by family, not key by key.
 */
const PLURAL = /^(.*)_(zero|one|two|few|many|other)$/;

const catalogueOf = (keys: string[]) => {
  const all = new Set(keys);
  const families = new Map<string, Set<string>>();
  const plain: string[] = [];
  for (const key of keys) {
    const m = PLURAL.exec(key);
    if (m && all.has(`${m[1]}_other`)) {
      if (!families.has(m[1])) families.set(m[1], new Set());
      families.get(m[1])!.add(m[2]);
    } else plain.push(key);
  }
  return { plain: new Set(plain), families };
};

const formsNeeded = (language: string, base: string) =>
  new Intl.PluralRules(language, { type: base.endsWith('_ordinal') ? 'ordinal' : 'cardinal' }).resolvedOptions().pluralCategories;

// 026 (R29, T074): the same "every key exists in both languages, every array the same length" check as the
// `translation` suite below, generalised to every namespace file — `help.json` included.
describe.each(namespaceNames)('locale namespace "%s" — en/ar parity', (ns) => {
  const { en: nsEn, ar: nsAr } = namespaceCatalogues[ns];
  const enCatalogue = catalogueOf(flatten(nsEn as Record<string, unknown>));
  const arCatalogue = catalogueOf(flatten(nsAr as Record<string, unknown>));

  it('has every English key (and array index) in Arabic', () => {
    expect([...enCatalogue.plain].filter((k) => !arCatalogue.plain.has(k))).toEqual([]);
    expect([...enCatalogue.families.keys()].filter((k) => !arCatalogue.families.has(k))).toEqual([]);
  });

  it('has every Arabic key (and array index) in English', () => {
    expect([...arCatalogue.plain].filter((k) => !enCatalogue.plain.has(k))).toEqual([]);
    expect([...arCatalogue.families.keys()].filter((k) => !enCatalogue.families.has(k))).toEqual([]);
  });

  it('has no empty strings', () => {
    const valueAt = (obj: unknown, dotted: string) =>
      dotted.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part as keyof typeof acc] : undefined), obj);
    const blank = (catalogue: unknown) => (k: string) => {
      const value = valueAt(catalogue, k);
      return typeof value !== 'string' || !value.trim();
    };
    const empty = [...flatten(nsEn as Record<string, unknown>).filter(blank(nsEn)).map((k) => `en: ${k}`), ...flatten(nsAr as Record<string, unknown>).filter(blank(nsAr)).map((k) => `ar: ${k}`)];
    expect(empty).toEqual([]);
  });
});

describe('client locale catalogues (FR-019, FR-021)', () => {
  const enKeys = new Set(flatten(en));
  const enCatalogue = catalogueOf(flatten(en));
  const arCatalogue = catalogueOf(flatten(ar));

  it('has every English key in Arabic', () => {
    expect([...enCatalogue.plain].filter((k) => !arCatalogue.plain.has(k))).toEqual([]);
    expect([...enCatalogue.families.keys()].filter((k) => !arCatalogue.families.has(k))).toEqual([]);
  });

  it('has every Arabic key in English', () => {
    expect([...arCatalogue.plain].filter((k) => !enCatalogue.plain.has(k))).toEqual([]);
    expect([...arCatalogue.families.keys()].filter((k) => !enCatalogue.families.has(k))).toEqual([]);
  });

  // Smoke walk 1 ("منذ 7 دقيقة"): a counted text has every plural form of its language.
  it('gives every plural text all the forms of its language (Arabic: zero, one, two, few, many, other)', () => {
    const missing = (language: string, families: Map<string, Set<string>>) =>
      [...families].flatMap(([base, forms]) => formsNeeded(language, base).filter((form) => !forms.has(form)).map((form) => `${language}: ${base}_${form}`));
    expect([...missing('en', enCatalogue.families), ...missing('ar', arCatalogue.families)]).toEqual([]);
  });

  it('words the counts added by 021 with plural forms', () => {
    for (const base of ['today.waiting_for', 'today.in_chair_for', 'alerts.more', 'alerts.waiting', 'hub.overview.plan_progress', 'hub.overview.teeth_count', 'visitCategory.booking_hint_new']) {
      expect(arCatalogue.families.get(base), base).toEqual(new Set(['zero', 'one', 'two', 'few', 'many', 'other']));
      expect(enCatalogue.families.get(base), base).toEqual(new Set(['one', 'other']));
    }
  });

  // Audit C2b nit: a count of one reads as one ("the other probed site"), not "the other 1 probed sites".
  it('words the perio no-bleeding button with plural forms', () => {
    expect(arCatalogue.families.get('perio.grid.no_bleeding_elsewhere')).toEqual(new Set(['zero', 'one', 'two', 'few', 'many', 'other']));
    expect(enCatalogue.families.get('perio.grid.no_bleeding_elsewhere')).toEqual(new Set(['one', 'other']));
  });

  it('words the counts added by 023 with plural forms', () => {
    expect(arCatalogue.families.get('notifications.unread')).toEqual(new Set(['zero', 'one', 'two', 'few', 'many', 'other']));
    expect(enCatalogue.families.get('notifications.unread')).toEqual(new Set(['one', 'other']));
  });

  it('words the counts added by 024 with plural forms', () => {
    for (const base of ['segments.patients_count', 'campaigns.audience', 'campaigns.send_to', 'campaigns.schedule_for', 'campaigns.page.cancel_sending']) {
      expect(arCatalogue.families.get(base), base).toEqual(new Set(['zero', 'one', 'two', 'few', 'many', 'other']));
      expect(enCatalogue.families.get(base), base).toEqual(new Set(['one', 'other']));
    }
    for (const key of ['nav.marketing', 'nav.segments', 'nav.campaigns', 'communication.marketing_window', 'consent.method.in_person', 'audit.entities.segment', 'audit.entities.campaign']) {
      expect(arCatalogue.plain.has(key), key).toBe(true);
    }
  });

  it('words the counts added by 053 phase 1b with plural forms (MVP v1.51 §28 RX16–RX20)', () => {
    for (const base of ['today.prescription_ready', 'prescriptions.sets.skipped', 'prescriptions.sets.save_hint', 'prescriptions.on_course.more']) {
      expect(arCatalogue.families.get(base), base).toEqual(new Set(['zero', 'one', 'two', 'few', 'many', 'other']));
      expect(enCatalogue.families.get(base), base).toEqual(new Set(['one', 'other']));
    }
    for (const rule of ['allergy_unknown', 'pregnancy_confirm', 'pregnancy_flag', 'breastfeeding_flag', 'weight_missing', 'weight_stale', 'paed_dose_range', 'paed_daily_max', 'paed_single_max']) {
      expect(arCatalogue.plain.has(`prescriptions.warnings.${rule}`), rule).toBe(true);
      expect(enCatalogue.plain.has(`prescriptions.warnings.${rule}`), rule).toBe(true);
    }
  });

  it('labels every message status, channel, template type, trigger and skip/fail reason of 023 in both languages', () => {
    const groups: Record<string, string[]> = {
      'messages.statuses': ['queued', 'sent', 'delivered', 'read', 'failed', 'skipped'],
      'messages.channels': ['whatsapp', 'sms', 'email'],
      // 024: + the marketing type and the two campaign skip reasons. 053 phase 1b (MVP v1.51 §28 RX17): + the prescription type.
      'messages.types': ['appointment_reminder', 'appointment_confirmation', 'follow_up', 'payment_reminder', 'general', 'report', 'marketing', 'prescription'],
      'messages.placeholders': ['prescription_number', 'prescription_lines', 'verify_code'],
      'messages.reasons': [
        'opted_out', 'no_recipient', 'no_template', 'patient_inactive', 'invalid_recipient', 'provider', 'channel_unavailable', 'marketing_opted_out', 'campaign_cancelled',
      ],
      'communication.triggers': ['appointment_confirmation', 'appointment_reminder_24h', 'appointment_reminder_2h', 'invoice_issued', 'invoice_overdue', 'follow_up_due'],
    };
    const missing = Object.entries(groups).flatMap(([group, names]) =>
      names.map((name) => `${group}.${name}`).filter((key) => !enCatalogue.plain.has(key) || !arCatalogue.plain.has(key))
    );
    expect(missing).toEqual([]);
    for (const key of ['nav.messages', 'nav.communication', 'hub.tabs.messages', 'resources.message_templates']) expect(arCatalogue.plain.has(key)).toBe(true);
  });

  it('has no empty strings', () => {
    const valueAt = (obj: unknown, dotted: string) =>
      dotted.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), obj);
    // Each catalogue's own keys (the plural forms differ between the languages).
    const blank = (catalogue: unknown) => (k: string) => {
      const value = valueAt(catalogue, k);
      return typeof value !== 'string' || !value.trim();
    };
    const empty = [...flatten(en).filter(blank(en)).map((k) => `en: ${k}`), ...flatten(ar).filter(blank(ar)).map((k) => `ar: ${k}`)];
    expect(empty).toEqual([]);
  });

  it('references only keys that exist (every literal t("…") in src)', () => {
    // 026 (T074): a literal key of any depth is checked against the union of every namespace's English keys —
    // a file scoped to another namespace (`useTranslation('help')`) means a different catalogue, and `content.test.ts`
    // checks the `help` namespace's own ids precisely, so this scan only needs to not false-fail on them.
    //
    // Any depth, not two segments (#905): the scan used to match `[a-z]+\.[a-z_]+` only, so a three-segment key such as
    // `clinic_data.restore.outcome.rolled-back_documents_aside` was invisible to it — and that key was written one level
    // higher than the card reads it, which put the bare code `rolled-back` on the screen in the state the card exists to name.
    // A locale check that cannot see the keys the app actually reads is testing the file, not the product.
    const unionKeys = new Set(enKeys);
    for (const ns of namespaceNames) {
      if (ns === 'translation') continue;
      for (const key of flatten(namespaceCatalogues[ns].en as Record<string, unknown>)) unionKeys.add(key);
    }
    // A key counts as present when it is a leaf, when a plural or ordinal family of it is (`visitCategory.nth` ->
    // `nth_ordinal_one`), or when it is a parent object a table reads as a header (`perio.research.measure`). Anything
    // else is a string the app asks for and no catalogue has, which renders as the key itself on the screen.
    const present = (key: string): boolean => {
      if (unionKeys.has(key)) return true;
      for (const candidate of unionKeys) {
        if (candidate.startsWith(`${key}_`)) return true;
        if (candidate.startsWith(`${key}.`)) return true;
      }
      return false;
    };
    const missing: string[] = [];
    for (const file of walk(srcDir)) {
      const content = fs.readFileSync(file, 'utf8');
      for (const m of content.matchAll(/\bt\(\s*['"]([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+)['"]/g)) {
        // A counted text exists as its plural family (`key_other`).
        if (!present(m[1])) missing.push(`${path.relative(srcDir, file)} → ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

// 027 (FR-040, FR-042): the shared checks — also run by the operator console against its own catalogues.
describe('shared locale checks (@clinic/ui/test-kit)', () => {
  it('has en/ar parity, every plural form and no empty string in every namespace', () => {
    expect(checkLocaleParity(localesRoot)).toEqual([]);
  });

  it('defines every key the shared kit reads, in both languages', () => {
    expect(checkKitKeys(localesRoot)).toEqual([]);
  });
});

describe('clinical terms (013 K3)', () => {
  it('names periodontitis (gum and bone disease) in Arabic, not gingivitis', () => {
    expect(ar.dental.condition_type.periodontitis).toBe('التهاب دواعم السن');
    expect(ar.dental.condition_type.periodontitis).not.toBe('التهاب اللثة');
  });
});
