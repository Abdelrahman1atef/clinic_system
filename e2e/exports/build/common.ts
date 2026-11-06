/**
 * 062 export harness: what every builder group shares - the fonts patched for node, the two catalogue translators, a Blob as bytes. Imported by the groups, never by the
 * checks (the checks only read files).
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createInstance, type TFunction } from 'i18next';
import { Font } from '@react-pdf/renderer';

import { setPrintContext } from '@client/reports/printContext';
import { CLINIC, PRINTING_USER } from '../registry/common';

export type Lang = 'en' | 'ar';
export type Builder = (lang: Lang) => Promise<Uint8Array>;

export const root = process.env.HARNESS_ROOT as string;
const client = path.join(root, 'client');

// Fonts are served from /fonts/cairo/ in the browser (copied there from the kit at build time); under node they are read from the kit's own folder, which is in every checkout.
const fontDir = path.join(root, 'packages', 'ui', 'fonts', 'cairo').split(path.sep).join('/');
const original = Font.register.bind(Font);
(Font as unknown as { register: (o: { family: string; fonts?: Array<{ src: string }> }) => void }).register = (o) =>
  original({ ...o, fonts: o.fonts?.map((f) => ({ ...f, src: f.src.replace('/fonts/cairo/', `${fontDir}/`) })) } as never);

const catalogue = (lang: Lang) => JSON.parse(readFileSync(path.join(client, 'public', 'locales', lang, 'translation.json'), 'utf8'));
const instances: Partial<Record<Lang, TFunction>> = {};
export const translator = async (lang: Lang): Promise<TFunction> => {
  if (!instances[lang]) {
    const i18n = createInstance();
    await i18n.init({ lng: lang, fallbackLng: 'en', resources: { en: { translation: catalogue('en') }, ar: { translation: catalogue('ar') } }, interpolation: { escapeValue: false } });
    instances[lang] = i18n.getFixedT(lang);
  }
  return instances[lang] as TFunction;
};
export const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** The interface language of a document made for `lang`: the date locale the visit documents use. */
export const localeOf = (lang: Lang) => (lang === 'ar' ? 'ar' : 'en');

/** FR-001: the clinic, the person at the printer and the printing moment every footer names - set before each build, the same for every run. */
export const preparePrint = async (lang: Lang) => {
  setPrintContext({
    clinic: { name: CLINIC.en, name_ar: CLINIC.ar },
    user: { name: PRINTING_USER.en, name_ar: PRINTING_USER.ar },
    timeFormat: '12h',
    t: await translator(lang),
    now: () => new Date('2026-11-20T09:42:00Z'),
    timeZone: 'Asia/Riyadh',
  });
};
