/**
 * The shared report primitives (`ReportDocument`, `ReportSection`, `ReportTable`) fed the cases FR-003 and A4 name, so a regression in how they treat text is caught in both languages
 * whatever report uses them: identifiers (a numeric file number, a previous file number, an 8-digit Gulf mobile, a spaced international phone, tooth codes), a drug with its dose,
 * free text with digits, and a count that opts in to local digits.
 */
import { bytes, type Builder } from '../common';

const LINES = {
  en: { file: 'File number', previous: 'Previous file number', phone: 'Phone', mobile: 'Mobile', teeth: 'Teeth', drug: 'Medicine', dose: 'Dose', note: 'Complaint', count: 'Visits this year' },
  ar: { file: 'رقم الملف', previous: 'رقم الملف السابق', phone: 'الهاتف', mobile: 'الجوال', teeth: 'الأسنان', drug: 'الدواء', dose: 'الجرعة', note: 'الشكوى', count: 'زيارات هذا العام' },
};

export const builders: Record<string, Builder> = {
  'shared-primitives': async (lang) => {
    const [{ ReportDocument, ReportSection, ReportTable }, { renderPdfBlob }, { ident, localDigits }] = await Promise.all([
      import('@client/reports/ReportDocument'),
      import('@client/reports/pdf'),
      import('@client/reports/digits'),
    ]);
    const rtl = lang === 'ar';
    const l = LINES[lang];
    const lines = [
      { label: l.file, value: ident('20260001', rtl) },
      { label: l.previous, value: ident('1045', rtl) },
      { label: l.phone, value: ident('+966 50 123 4567', rtl) },
      { label: l.mobile, value: ident('55123456', rtl) },
      { label: l.teeth, value: ident('16, 26', rtl) },
      { label: l.drug, value: 'Amoxicillin 500 mg' },
      { label: l.dose, value: 'Amoxicillin 500 mg · 3 times a day' },
      { label: l.note, value: rtl ? 'ألم منذ 3 أيام' : 'Pain for 3 days' },
      { label: l.count, value: localDigits('5', rtl) },
    ];
    return bytes(
      await renderPdfBlob(
        <ReportDocument title={rtl ? 'اختبار الأرقام والمعرفات' : 'Digits and identifiers'} rtl={rtl}>
          <ReportSection title={rtl ? 'القيم' : 'Values'} lines={lines} rtl={rtl} />
          <ReportTable
            title={rtl ? 'الأدوية' : 'Medicines'}
            columns={rtl ? ['الدواء', 'الجرعة'] : ['Medicine', 'Dose']}
            rows={[['Amoxicillin 500 mg', 'Amoxicillin 500 mg · 3 times a day']]}
            rtl={rtl}
          />
        </ReportDocument>
      )
    );
  },
};
