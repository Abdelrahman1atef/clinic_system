import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import en from '../../public/locales/en/translation.json';
import ar from '../../public/locales/ar/translation.json';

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

  it('labels every message status, channel, template type, trigger and skip/fail reason of 023 in both languages', () => {
    const groups: Record<string, string[]> = {
      'messages.statuses': ['queued', 'sent', 'delivered', 'read', 'failed', 'skipped'],
      'messages.channels': ['whatsapp', 'sms', 'email'],
      // 024: + the marketing type and the two campaign skip reasons.
      'messages.types': ['appointment_reminder', 'appointment_confirmation', 'follow_up', 'payment_reminder', 'general', 'report', 'marketing'],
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
    const missing: string[] = [];
    for (const file of walk(srcDir)) {
      const content = fs.readFileSync(file, 'utf8');
      for (const m of content.matchAll(/\bt\(\s*['"]([a-z_]+\.[a-z_]+)['"]/g)) {
        // A counted text exists as its plural family (`key_other`).
        if (!enKeys.has(m[1]) && !enKeys.has(`${m[1]}_other`)) missing.push(`${path.relative(srcDir, file)} → ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('clinical terms (013 K3)', () => {
  it('names periodontitis (gum and bone disease) in Arabic, not gingivitis', () => {
    expect(ar.dental.condition_type.periodontitis).toBe('التهاب دواعم السن');
    expect(ar.dental.condition_type.periodontitis).not.toBe('التهاب اللثة');
  });
});
