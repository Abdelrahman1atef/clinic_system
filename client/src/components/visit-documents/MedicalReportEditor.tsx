import { useTranslation } from 'react-i18next';
import { Textarea } from '../ui';
import { BODY_MAX, BODY_MIN, bodyLength, bodyProblem } from './visitDocuments';

export interface MedicalReportEditorProps {
  en: string;
  ar: string;
  onEn: (value: string) => void;
  onAr: (value: string) => void;
  disabled?: boolean;
}

/**
 * v1.63.14 (MVP §29 VD5): the doctor's statement in English and Arabic - each 20-4000 characters, at least one of them - prefilled from the visit and editable,
 * with live counters. A statement written in one language stands in both framings of the printed report.
 */
export function MedicalReportEditor({ en, ar, onEn, onAr, disabled }: MedicalReportEditorProps) {
  const { t } = useTranslation();
  const problem = (text: string) => {
    const found = bodyProblem(text);
    return found ? t(`visitDocuments.report.${found}`, { min: BODY_MIN, max: BODY_MAX }) : undefined;
  };
  const counter = (text: string) => t('visitDocuments.report.counter', { current: bodyLength(text), max: BODY_MAX });
  const neither = bodyLength(en) === 0 && bodyLength(ar) === 0;

  return (
    <div className="space-y-ds-3" data-testid="medical-report-editor">
      <div className="grid gap-ds-3 md:grid-cols-2">
        <Textarea
          name="medical-report-en"
          label={t('visitDocuments.report.text_en')}
          dir="ltr"
          rows={8}
          disabled={disabled}
          value={en}
          maxLength={BODY_MAX + 500}
          hint={counter(en)}
          error={problem(en)}
          onChange={(e) => onEn(e.target.value)}
        />
        <Textarea
          name="medical-report-ar"
          label={t('visitDocuments.report.text_ar')}
          dir="rtl"
          rows={8}
          disabled={disabled}
          value={ar}
          maxLength={BODY_MAX + 500}
          hint={counter(ar)}
          error={problem(ar)}
          onChange={(e) => onAr(e.target.value)}
        />
      </div>
      <p className={neither ? 'text-sm text-danger-text' : 'text-sm text-text-secondary'}>{t('visitDocuments.report.one_language', { min: BODY_MIN })}</p>
    </div>
  );
}

export default MedicalReportEditor;
