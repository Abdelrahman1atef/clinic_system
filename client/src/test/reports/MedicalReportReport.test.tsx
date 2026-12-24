import { describe, expect, it, vi } from 'vitest';

// react-pdf renders with its own layout engine (no DOM) - mocked at the module boundary (as PrescriptionReport.test) so the element tree can be read.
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
import { MedicalReport } from '../../reports/MedicalReportReport';
import type { VisitDocumentWithLetterhead } from '../../api/visit-documents';
import { FIXED_AR, FIXED_EN, collect, innermostHolding, medicalDocument, printed, textMargins } from './visitDocumentFixtures';

const render = (document: VisitDocumentWithLetterhead, visitCancelled = false, language = 'en') =>
  MedicalReport({ document, visitCancelled, logo: null, tEn: i18n.getFixedT('en'), tAr: i18n.getFixedT('ar'), language });

/** v1.63.14 (MVP §29 VD5, VD7, VD9, VD11): the medical report's print. */
describe('MedicalReport', () => {
  it.each(['en', 'ar'])('embeds the issued signature in %s', (language) => {
    const signature = 'data:image/png;base64,issued-signature';
    const tree = render(medicalDocument({ provider_assets: { signature, stamp: null } }), false, language);
    expect(JSON.stringify(tree)).toContain(signature);
  });
  it('prints the recommendation dates and fixed wording using the issued snapshot', () => {
    const doc = medicalDocument();
    const tree = render({
      ...doc,
      kind: 'medical_rest_recommendation',
      number: 'RR-2026-00001',
      rest_start: '2026-11-19',
      rest_end: '2026-11-20',
      rest_letterhead: { clinic: doc.letterhead.clinic, branch: doc.letterhead.branch, patient_name: 'Issued Patient Name', patient_name_ar: 'اسم المريض عند الإصدار' },
      rest_template: {
        id: 'EG_MEDICAL_REST_PATIENT_COPY_V1', country: 'EG', document_type: 'medical_rest_recommendation', layout: 'compact',
        title_en: 'Egypt · Patient copy', title_ar: 'مصر · نسخة المريض',
        purpose_en: 'Patient handover.', purpose_ar: 'نسخة المريض.', required_fields_en: [], required_fields_ar: [],
        use_notes_en: 'Not statutory.', use_notes_ar: 'ليست قانونية.', wording_en: 'This patient copy records the recommendation.', wording_ar: 'تسجل نسخة المريض التوصية.',
        disclaimer_en: 'This document does not grant statutory sick leave.', disclaimer_ar: 'هذه الوثيقة لا تمنح إجازة مرضية قانونية.',
        sections: { patient: true, recommendation_period: true, treating_clinician: true },
      },
      body_en: null,
      body_ar: null,
      fixed_line: { en: 'This document does not grant statutory sick leave.', ar: 'هذه الوثيقة لا تمنح إجازة مرضية قانونية.' },
    });
    const body = printed(tree);
    expect(collect(tree).pageSizes).toEqual(['A4']);
    expect(body).toContain('Egypt · Patient copy - مصر · نسخة المريض');
    expect(body).toContain('This patient copy records the recommendation.');
    expect(body).toContain('تسجل نسخة المريض التوصية.');
    expect(body).toContain('Patient details / بيانات المريض');
    expect(body).toContain('Recommended rest period / فترة الراحة الموصى بها');
    expect(body).toContain('Treating clinician / الطبيب المعالج');
    expect(body).toContain('End date (inclusive)');
    expect(body).toContain('Issued Patient Name');
    expect(body).toContain('does not grant statutory sick leave');
    expect(body).not.toContain(doc.patient_id_number);
  });
  it('prints on A4 with the title, number and letterhead in both languages whatever the interface language', () => {
    for (const language of ['en', 'ar']) {
      const tree = render(medicalDocument(), false, language);
      expect(collect(tree).pageSizes).toEqual(['A4']);
      const body = printed(tree);
      expect(body).toContain('Medical report - تقرير طبي');
      expect(body).toContain('MR-2026-00001');
      expect(body).toContain('Smile Clinic');
      expect(body).toContain('عيادة الابتسامة');
      expect(body).toContain('MOH-9');
      expect(body).toContain('King Fahd Road');
      expect(body).toContain('+966500000001');
      expect(body).toContain('Patient / المريض');
    }
  });

  it('prints the wording as one note in both languages - English first, its Arabic directly under it - each only when present, one paragraph per line', () => {
    const both = printed(render(medicalDocument()));
    expect(both).toContain('راجعت المريضة اليوم.');
    expect(both).toContain('تم إجراء حشوة للسن 16.');
    expect(both).toContain('The patient attended today.');
    expect(both).toContain('A filling was placed on tooth 16.');
    // the pair reads English then Arabic, and the two languages sit together: no paragraph gap between the English's last line and the Arabic's first
    expect(both.indexOf('A filling was placed on tooth 16.')).toBeLessThan(both.indexOf('راجعت المريضة اليوم.'));
    const note = innermostHolding(render(medicalDocument()), 'View', ['The patient attended today.', 'راجعت المريضة اليوم.']);
    expect(note).not.toBeNull();
    const margins = textMargins(note!);
    const marginUnder = (line: string) => margins.find((m) => m.text.includes(line))?.marginBottom;
    expect(marginUnder('A filling was placed on tooth 16.')).toBe(0); // the English's last line, so the Arabic starts on the very next line
    expect(marginUnder('تم إجراء حشوة للسن 16.')).toBeGreaterThan(0); // the Arabic's last line keeps the note's own paragraph margin
    const onlyEnglish = printed(render(medicalDocument({ body_ar: null })));
    expect(onlyEnglish).toContain('The patient attended today.');
    expect(onlyEnglish).not.toContain('راجعت المريضة');
    const onlyArabic = printed(render(medicalDocument({ body_en: '   ' })));
    expect(onlyArabic).toContain('راجعت المريضة اليوم.');
    expect(onlyArabic).not.toContain('The patient attended today.');
  });

  it('always prints the fixed line in both languages - even with no wording, and from the catalogue when the document lacks it', () => {
    for (const doc of [medicalDocument(), medicalDocument({ body_ar: null, body_en: null }), medicalDocument({ status: 'cancelled', wording_confirmed: false })]) {
      const body = printed(render(doc));
      expect(body).toContain(FIXED_EN);
      expect(body).toContain(FIXED_AR);
    }
    const bare = printed(render(medicalDocument({ fixed_line: { en: '', ar: '' } })));
    expect(bare).toContain('It is not a sick leave and does not grant leave from work.');
    expect(bare).toContain('هذا تقرير طبي وليس إجازة مرضية');
  });

  it('puts the fixed line under the wording and before the signer', () => {
    const body = printed(render(medicalDocument()));
    expect(body.indexOf('A filling was placed')).toBeLessThan(body.indexOf(FIXED_EN));
    expect(body.indexOf(FIXED_EN)).toBeLessThan(body.indexOf('SCFHS-12345'));
  });

  it('carries the sample mark while the wording was not confirmed, and none once it was', () => {
    const sample = printed(render(medicalDocument({ wording_confirmed: false })));
    expect(sample).toContain('Sample - wording not confirmed');
    expect(sample).toContain('نموذج - الصياغة غير مؤكدة');
    const confirmed = printed(render(medicalDocument({ wording_confirmed: true })));
    expect(confirmed).not.toContain('Sample - wording not confirmed');
    expect(confirmed).not.toContain('نموذج');
  });

  it('reprints a cancelled report under CANCELLED with the reason, and an issued one without', () => {
    const cancelled = printed(
      render(medicalDocument({ status: 'cancelled', cancelled: { at: '2026-11-05T11:00:00.000Z', by: { id: 'u2', name: 'Dina Doctor', name_ar: null }, reason: 'Wrong patient' } }))
    );
    expect(cancelled).toContain('CANCELLED / ملغى');
    expect(cancelled).toContain('Wrong patient');
    expect(cancelled).toContain('Reason for cancellation / سبب الإلغاء');
    const issued = printed(render(medicalDocument()));
    expect(issued).not.toContain('CANCELLED');
    expect(issued).not.toContain('Reason for cancellation');
  });

  it('adds "Visit cancelled" only when the visit was cancelled', () => {
    expect(printed(render(medicalDocument(), true))).toContain('Visit cancelled / الزيارة ملغاة');
    expect(printed(render(medicalDocument(), false))).not.toContain('Visit cancelled');
  });

  it('prints the ID number line only when the report holds one', () => {
    const withId = printed(render(medicalDocument({ patient_id_number: '1012345678' })));
    expect(withId).toContain('ID number / رقم الهوية');
    expect(withId).toContain('1012345678');
    // the letterhead's patient has a national id too: the report prints the snapshot taken at issue, never that
    const without = printed(render(medicalDocument({ patient_id_number: null })));
    expect(without).not.toContain('ID number');
    expect(without).not.toContain('1012345678');
  });

  it('prints the patient box (file number, age at issue, gender) and the signer with signature and stamp boxes', () => {
    const body = printed(render(medicalDocument()));
    expect(body).toContain('P-00001');
    expect(body).toContain('36 years / 36 سنة');
    expect(body).toContain('Female / أنثى');
    expect(body).toContain('Dina Doctor / دينا');
    expect(body).toContain('General dentistry');
    expect(body).toContain('SCFHS-12345');
    expect(body).toContain('Signature / التوقيع');
    expect(body).toContain('Stamp / الختم');
  });

  it('has no verification code, no QR and no leave wording beyond the fixed line', () => {
    const tree = render(medicalDocument({ wording_confirmed: false }));
    const body = printed(tree);
    expect(body).not.toMatch(/qr|verif|scan|code/i);
    expect(body).not.toMatch(/rest days|rest from|days of rest|leave from \d|leave period/i);
    expect(collect(tree).images).toEqual([]);
    expect(JSON.stringify(tree)).not.toMatch(/Svg|Path/);
  });
});
