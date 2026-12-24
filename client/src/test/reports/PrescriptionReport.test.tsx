import { describe, expect, it, vi } from 'vitest';

// react-pdf renders with its own layout engine (no DOM) — mocked at the module boundary (as ReportDocument.test) so the report's
// element tree can be inspected as plain React elements.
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

import i18n from '../../i18n';
import { PrescriptionReport, qrTextOf } from '../../reports/PrescriptionReport';
import { ReportDocument } from '../../reports/ReportDocument';
import { issued, item, letterhead } from '../components/prescriptions/fixtures';
import { serialize } from './serialize';

const render = (over: Parameters<typeof issued>[0] = {}, paper: 'a5' | 'a4' = 'a5') => {
  const rx = issued(over);
  const language = rx.print_language;
  return PrescriptionReport({
    prescription: rx,
    letterhead: { ...letterhead, clinic: letterhead.clinic && { ...letterhead.clinic, paper_size: paper } },
    logo: null,
    t: i18n.getFixedT(language),
    tOther: i18n.getFixedT(language === 'ar' ? 'en' : 'ar'),
    locale: language === 'ar' ? 'ar-EG' : 'en-GB',
    qr: { d: 'M2 2h1v1h-1z', size: 25 },
  });
};

/** The document as one string: every prop and text in the tree. */
const text = (element: unknown) => serialize(element);

/** 053 (MVP v1.51 §28 RX15, D6, SC-005): the prescription's print. */
describe('PrescriptionReport', () => {
  it('prints on A5 by default and on A4 by the clinic\'s setting', () => {
    expect(render().props.size).toBe('A5');
    expect(render({}, 'a4').props.size).toBe('A4');
    expect(render().props.compactLineSpacing).toBe(true);
    expect(render({}, 'a4').props.compactLineSpacing).toBe(false);
  });

  it('runs right to left in Arabic with bilingual headings, the generic name in Latin and the directions in Arabic', () => {
    const report = render({ print_language: 'ar' });
    expect(report.props.rtl).toBe(true);
    expect(report.props.title).toMatch(/وصفة طبية \/ Prescription/);
    const body = text(report);
    expect(body).toContain('Amoxicillin 500 mg');
    expect(body).toContain('أكمل الكورس كاملًا.');
    expect(body).not.toContain('Complete the full course.');
    expect(render({ print_language: 'en' }).props.rtl).toBe(false);
  });

  it('carries the clinic\'s licence, the prescriber\'s name and licence, the allergies line and the QR of "RX-… · code"', () => {
    const report = render();
    expect(report.props.organization).toMatchObject({ name: 'Smile Clinic', tax_id: 'MOH-9' });
    const body = text(report);
    expect(body).toContain('SCFHS-12345');
    expect(body).toContain('Latex');
    expect(qrTextOf(issued())).toBe('RX-2026-00001 · ABCD2345');
    expect(body).toContain('RX-2026-00001 · ABCD2345');
    expect(text(render({ allergies_snapshot: [] }))).toContain('Not recorded');
    // 053 phase 1b (RX21): the patient said "no known allergies" when it was issued.
    expect(text(render({ allergies_snapshot: [], allergy_status_snapshot: 'none_known' }))).toContain('None known');
  });

  it('says Do not substitute and the PRN reason on the line', () => {
    const body = text(render({ items: [item({ substitution_allowed: false, prn: true, prn_reason: 'pain' })] }));
    expect(body).toContain('Do not substitute');
    expect(body).toContain('when needed: pain');
  });

  it('reprints a cancelled prescription under CANCELLED (RX8)', () => {
    expect(render({ status: 'cancelled', cancel_reason: 'Wrong drug' }).props.watermark).toMatch(/CANCELLED/);
    expect(render().props.watermark).toBeUndefined();
  });

  it.each(['en', 'ar'] as const)('embeds the issued stamp in %s', (print_language) => {
    const stamp = 'data:image/png;base64,issued-stamp';
    const prescriber = issued().prescriber_snapshot!;
    expect(text(render({ print_language, prescriber_snapshot: { ...prescriber, assets: { signature: null, stamp } } }))).toContain(stamp);
  });

  it('#535: hands the clinic logo and the opacity derived from it to the page, and keeps CANCELLED alone on a cancelled one', () => {
    const logo = 'data:image/png;base64,CLINIC-LOGO';
    const props = { letterhead, t: i18n.getFixedT('en'), tOther: i18n.getFixedT('ar'), locale: 'en-GB', qr: { d: 'M2 2h1v1h-1z', size: 25 } };
    const plain = PrescriptionReport({ prescription: issued(), logo, logoOpacity: 0.11, ...props });
    expect(plain.props.organization).toMatchObject({ logo, logo_opacity: 0.11 });
    expect(plain.props.watermark).toBeUndefined();
    const cancelled = PrescriptionReport({ prescription: issued({ status: 'cancelled', cancel_reason: 'Wrong drug' }), logo, logoOpacity: 0.11, ...props });
    // the label is still the document's mark, and it still reads CANCELLED
    expect(cancelled.props.watermark).toMatch(/CANCELLED/);
    expect(cancelled.props.organization).toMatchObject({ logo, logo_opacity: 0.11 });
  });

  it('gives ReportDocument the page size and the mark', () => {
    const doc = ReportDocument({ title: 't', rtl: false, size: 'A5', watermark: 'CANCELLED', children: null });
    const page = doc.props.children as { props: { size: string; children: unknown[] } };
    expect(page.props.size).toBe('A5');
    expect(serialize(page)).toContain('CANCELLED');
  });
});
