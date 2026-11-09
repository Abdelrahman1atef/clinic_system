import { describe, expect, it, vi } from 'vitest';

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
import { DetailedReport, MAX_EMBEDDED_IMAGES, embeddedOf, intakeRows, type EmbeddedImage } from '../../reports/DetailedReport';
import type { DetailedReport as DetailedReportData } from '../../api/visit-documents';
import { attachment, collect, detailedReport, printed } from './visitDocumentFixtures';

const tEn = i18n.getFixedT('en');
const tAr = i18n.getFixedT('ar');

const render = (report: DetailedReportData, images: EmbeddedImage[] = [], toothMode: 'universal' | 'fdi' = 'universal') =>
  DetailedReport({ report, logo: null, images, tEn, tAr, language: 'en', toothMode });

const image = (id: string): EmbeddedImage => ({ id, src: `data:image/jpeg;base64,${id}` });

/** v1.63.14 (MVP §29 VD10, FR-085): the detailed doctor's report's print. */
describe('DetailedReport', () => {
  it('prints on A4 with both-language headings, the letterhead, the patient and the visit header', () => {
    const tree = render(detailedReport());
    expect(collect(tree).pageSizes).toEqual(['A4']);
    const body = printed(tree);
    expect(body).toContain("Detailed doctor's report - التقرير الطبي المفصل");
    expect(body).toContain('Smile Clinic');
    expect(body).toContain('Sara Ali / سارة علي');
    expect(body).toContain('ENC-00001');
    // the server sends instants; the report prints their clock time (HH:mm) in the device's zone, never the raw ISO text
    const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    expect(body).toContain(`${clock('2026-11-05T09:00:00.000Z')} - ${clock('2026-11-05T09:40:00.000Z')}`);
    expect(body).not.toContain('T09:00');
    expect(body).toContain('Dina Doctor / دينا');
    expect(body).toContain('Pain on the upper right side');
    expect(body).toContain('Deep caries.');
    expect(body).toContain('No swelling.');
    // no examination notes: the heading is left out too
    expect(body).not.toContain('Examination notes');
  });

  it('prints the diagnoses and the procedures with codes, certainty, teeth in the print notation, surfaces, kind, status and the plan flag', () => {
    const body = printed(render(detailedReport()));
    expect(body).toContain('K02.1');
    // 062 FR-072: the space before "في" is written twice (it is drawn once)
    expect(body).toContain('Dental caries into dentine / تسوس  في العاج');
    expect(body).toContain('Confirmed / مؤكد');
    expect(body).toContain('Composite filling');
    expect(body).toContain('M, O');
    expect(body).toContain('Completed / منجز');
    expect(body).toContain('Yes / نعم');
    expect(body).toMatch(/Filling \/ /);
    // tooth 3 (Universal) is 16 in FDI
    expect(printed(render(detailedReport(), [], 'fdi'))).toContain('16');
    expect(body).toContain('Tooth numbering: Universal / ترقيم الأسنان:');
  });

  it('leaves a table out when it has no rows', () => {
    const body = printed(render(detailedReport({ diagnoses: [], procedures: [] })));
    expect(body).not.toContain('Diagnoses');
    expect(body).not.toContain('Procedures');
    expect(body).not.toContain('Tooth numbering');
  });

  it('prints the issued prescriptions and the intake when the printer may read them', () => {
    const body = printed(render(detailedReport()));
    expect(body).toContain('Issued prescriptions / الوصفات الطبية الصادرة');
    expect(body).toContain('RX-2026-00001');
    expect(body).toContain('Amoxicillin 500 mg · Capsule');
    expect(body).toContain('1 capsule · three times a day · 5 days');
    expect(body).toContain('Vital signs and measurements');
    expect(body).toContain('120/80 mmHg');
    expect(body).toContain('72 bpm');
    expect(body).toContain('36.8 °C');
    expect(body).toContain('22.9');
  });

  it('leaves prescriptions, intake and attachments out entirely when the report holds null for them', () => {
    const body = printed(render(detailedReport({ prescriptions: null, intake: null, attachments: null }), [image('a1')]));
    expect(body).not.toContain('Issued prescriptions');
    expect(body).not.toContain('RX-2026');
    expect(body).not.toContain('Amoxicillin');
    expect(body).not.toContain('Vital signs');
    expect(body).not.toContain('120/80');
    expect(body).not.toContain('Attachments');
    expect(body).not.toContain('Bitewing');
    expect(collect(render(detailedReport({ attachments: null }), [image('a1')])).images).toEqual([]);
  });

  it('prints only the intake keys that exist: one blood-pressure row, the glucose timing, the note', () => {
    expect(intakeRows({}, tEn, tAr)).toEqual([]);
    const rows = intakeRows({ systolic: 130, diastolic: null, blood_glucose: 95, glucose_timing: 'fasting', notes: 'After a walk', pulse: '70' }, tEn, tAr);
    expect(rows.map((r) => r.value)).toEqual(['130/— mmHg', '70 bpm', '95 mg/dL (Fasting)', 'After a walk']);
    expect(rows.filter((r) => r.label.startsWith('Blood pressure'))).toHaveLength(1);
  });

  it('embeds only the ticked images the report lists as embeddable, under title, date and teeth, never split across pages', () => {
    const tree = render(detailedReport(), [image('a1'), image('a2'), image('pdf1'), image('unknown')]);
    const collected = collect(tree);
    expect(collected.images).toEqual([image('a1').src, image('a2').src]);
    const body = collected.texts.join('\n');
    expect(body).toContain('Bitewing');
    expect(body).toContain('Teeth / الأسنان: 3');
    // an image without a title is shown under its file name
    expect(body).toContain('photo.png');
    expect(JSON.stringify(tree)).not.toContain(image('pdf1').src);
  });

  it('lists every other attachment, and an embeddable one that was not ticked or not readable, by name and date only', () => {
    const body = printed(render(detailedReport(), [image('a1')]));
    expect(body).toContain('Attachments not embedded / مرفقات غير مضمّنة');
    expect(body).toMatch(/Lab result · \d{1,2} \w+ \d{4}/);
    expect(body).toContain('photo.png ·');
    // the embedded one is not repeated in the list
    expect(body.match(/Bitewing/g)).toHaveLength(1);
    const none = printed(render(detailedReport({ attachments: [attachment({ id: 'a1' })] }), [image('a1')]));
    expect(none).not.toContain('Attachments not embedded');
  });

  it('never embeds more than ten images', () => {
    const attachments = Array.from({ length: 12 }, (_, i) => attachment({ id: `i${i}`, title: `Image ${i}` }));
    const images = attachments.map((a) => image(a.id));
    const collected = collect(render(detailedReport({ attachments }), images));
    expect(MAX_EMBEDDED_IMAGES).toBe(10);
    expect(collected.images).toHaveLength(10);
    expect(embeddedOf(attachments, images)).toHaveLength(10);
    // the 11th and 12th are listed by name
    const body = collected.texts.join('\n');
    expect(body).toContain('Attachments not embedded');
    expect(body).toContain('Image 10 ·');
    expect(body).toContain('Image 11 ·');
  });

  it('counts a repeated id once', () => {
    expect(embeddedOf([attachment({ id: 'a1' })], [image('a1'), image('a1')])).toHaveLength(1);
  });

  it('adds "Visit cancelled" for a cancelled visit and the follow-up section when there is one', () => {
    const body = printed(render(detailedReport({ encounter: { ...detailedReport().encounter, status: 'cancelled' } })));
    expect(body).toContain('Visit cancelled / الزيارة ملغاة');
    expect(body).toContain('Follow-up / المتابعة');
    expect(body).toContain('Review the filling');
    const none = printed(render(detailedReport({ follow_up: { needed: false, date: null, notes: null } })));
    expect(none).not.toContain('Follow-up');
  });

  it('never prints money, whatever the data holds', () => {
    const report = {
      ...detailedReport(),
      total: '777.77',
      price: '666.66',
      procedures: [{ ...detailedReport().procedures[0], price: '555.55', fee: '444.44', amount: '333.33' }],
    } as unknown as DetailedReportData;
    const tree = render(report, [image('a1')]);
    const body = printed(tree);
    for (const figure of ['777.77', '666.66', '555.55', '444.44', '333.33']) expect(body).not.toContain(figure);
    expect(body).not.toMatch(/price|fee\b|amount|total|currency|invoice|balance|paid/i);
    expect(body).not.toMatch(/\bSAR\b/);
  });

  it('has no QR and no verification code', () => {
    const body = printed(render(detailedReport(), [image('a1')]));
    expect(body).not.toMatch(/\bqr\b|verif/i);
  });
});
