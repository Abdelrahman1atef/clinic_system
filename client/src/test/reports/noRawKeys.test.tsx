import { describe, expect, it, vi } from 'vitest';

// react-pdf renders with its own layout engine (no DOM) - mocked at the module boundary so a report's element tree can be inspected as plain React elements.
vi.mock('@react-pdf/renderer', () => {
  const passthrough = (name: string) => {
    const Component = (props: Record<string, unknown>) => props;
    Component.displayName = name;
    return Component;
  };
  return {
    Document: passthrough('Document'),
    Page: passthrough('Page'),
    View: passthrough('View'),
    Text: passthrough('Text'),
    Image: passthrough('Image'),
    Svg: passthrough('Svg'),
    Path: passthrough('Path'),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet },
    Font: { register: vi.fn(), registerHyphenationCallback: vi.fn() },
  };
});

import type { TFunction } from 'i18next';
import i18n from '../../i18n';
import { DetailedReport } from '../../reports/DetailedReport';
import { MedicalReport } from '../../reports/MedicalReportReport';
import { PrescriptionReport } from '../../reports/PrescriptionReport';
import { ReviewNoticeReport } from '../../reports/ReviewNoticeReport';
import { issued, letterhead as rxLetterhead } from '../components/prescriptions/fixtures';
import { detailedReport, medicalDocument, printed, reviewNotice } from './visitDocumentFixtures';

/**
 * A translator that remembers every key it could not translate. i18next answers a missing key with the key itself, so a catalogue gap (a key absent from BOTH languages,
 * which the locale parity test cannot see) would print as raw text such as `prescriptions.item.days` on a document a patient takes away.
 */
const recording = (lng: 'en' | 'ar') => {
  const real = i18n.getFixedT(lng);
  const missing: string[] = [];
  const t = ((key: string, options?: Record<string, unknown>) => {
    const value = real(key, options as never) as unknown;
    if (typeof value !== 'string' || value === key || value === '') missing.push(`${lng}:${key}`);
    return value;
  }) as unknown as TFunction;
  return { t, missing };
};

/** A catalogue key that survived into the printed text: a dotted lower-case token under one of the app's namespaces. */
const RAW_KEY = /\b(?:visitDocumentReports|visitDocuments|prescriptions|intake|dental|reports|common|errors|timeline|hub)\.[a-z0-9_]+(?:\.[a-z0-9_]+)*\b/;

const check = (build: (en: TFunction, ar: TFunction) => unknown, text: (tree: unknown) => string) => {
  const en = recording('en');
  const ar = recording('ar');
  const tree = build(en.t, ar.t);
  expect([...en.missing, ...ar.missing]).toEqual([]);
  expect(text(tree)).not.toMatch(RAW_KEY);
};

describe('rendered reports never print a raw translation key', () => {
  for (const language of ['en', 'ar']) {
    it(`the medical report (${language}): confirmed, unconfirmed, cancelled, and the visit cancelled`, () => {
      for (const over of [{}, { wording_confirmed: true }, { status: 'cancelled' as const, cancelled: { at: '2026-11-05T12:00:00.000Z', by: { id: 'u', name: 'Dina Doctor', name_ar: 'دينا' }, reason: 'Wrong visit' } }]) {
        check(
          (tEn, tAr) => MedicalReport({ document: medicalDocument(over), visitCancelled: true, logo: null, tEn, tAr, language }),
          (tree) => printed(tree as never)
        );
      }
    });

    it(`the review notice (${language}): with a time and a reason, and without`, () => {
      for (const over of [{}, { follow_up: { date: '2026-11-19', time: null, reason: null, source: 'appointment' as const } }]) {
        check(
          (tEn, tAr) => ReviewNoticeReport({ notice: reviewNotice(over), logo: null, tEn, tAr, language }),
          (tree) => printed(tree as never)
        );
      }
    });

    it(`the detailed report (${language}): every section, the teeth in both notations, the images and the files listed`, () => {
      for (const toothMode of ['universal', 'fdi'] as const) {
        check(
          (tEn, tAr) =>
            DetailedReport({
              report: detailedReport(),
              logo: null,
              images: [{ id: 'a1', src: 'data:image/jpeg;base64,AA==' }],
              tEn,
              tAr,
              language,
              toothMode,
            }),
          (tree) => printed(tree as never)
        );
      }
    });
  }

  for (const language of ['en', 'ar'] as const) {
    it(`the prescription (${language}) - the report the visit documents copy their approach from`, () => {
      const rx = issued({ print_language: language });
      check(
        (t, tOther) => PrescriptionReport({ prescription: rx, letterhead: rxLetterhead, logo: null, t: language === 'en' ? t : tOther, tOther: language === 'en' ? tOther : t, locale: language === 'ar' ? 'ar-EG' : 'en-GB', qr: { d: 'M2 2h1v1h-1z', size: 25 } }),
        (tree) => JSON.stringify(tree)
      );
    });
  }

  it('a day count prints as a number and the word, in both languages (the plural keys resolve)', () => {
    const body = printed(DetailedReport({ report: detailedReport(), logo: null, images: [], tEn: i18n.getFixedT('en'), tAr: i18n.getFixedT('ar'), language: 'en', toothMode: 'universal' }) as never);
    expect(body).toMatch(/5 days/);
    expect(body).toMatch(/5 أيام/);
  });
});
