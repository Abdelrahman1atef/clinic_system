import { usePermissions } from '../../hooks/usePermissions';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BadgeCheck, Eye, Save } from 'lucide-react';
import i18n from '../../i18n';
import { isApiError } from '../../api/client';
import { visitDocumentsApi, type Letterhead, type ReviewNotice, type VisitDocumentTemplate, type VisitDocumentWithLetterhead } from '../../api/visit-documents';
import type { AuthUser } from '../../api/auth';
import { useAuth } from '../../context/AuthContext';
import { MedicalReport } from '../../reports/MedicalReportReport';
import { ReviewNoticeReport } from '../../reports/ReviewNoticeReport';
import { renderPdfBlob } from '../../reports/pdf';
import { Alert, Badge, Button, Card, Checkbox, Chip, SegmentedControl, Textarea, useToast } from '../ui';
import { dateLocale } from '../../utils/date';
import { TEMPLATE_MAX, placeholdersFor, renderSample, type TemplatePlaceholder } from './visitDocuments';

const sampleLetterhead = (user: AuthUser | null): Letterhead => ({
  clinic: {
    id: 'preview-clinic', name: user?.organization?.name ?? 'Jawda Dental Clinic',
    name_ar: user?.organization?.name_ar ?? 'عيادات جودة لطب الأسنان', license_number: 'CLINIC-12345', phone: '+966 11 555 0100', has_logo: false,
  },
  branch: {
    id: 'preview-branch', name: user?.branches?.find((branch) => branch.id === user.branch_id)?.name ?? 'Main Branch',
    name_ar: user?.branches?.find((branch) => branch.id === user.branch_id)?.name_ar ?? 'الفرع الرئيسي',
    address: 'King Fahd Road', city: 'Riyadh', phone: '+966 11 555 0100',
  },
  patient: {
    id: 'preview-patient', patient_number: 'P-000123', first_name: 'Sara', last_name: 'Ahmed', first_name_ar: 'سارة', last_name_ar: 'أحمد',
    date_of_birth: '1992-05-14', gender: 'female', national_id: '1000000000', status: 'active',
  },
});

const sampleIssuer = (user: AuthUser | null) => ({
  id: user?.id ?? 'preview-doctor', name: [user?.first_name, user?.last_name].filter(Boolean).join(' ') || 'Dr. Sample Provider',
  name_ar: [user?.first_name_ar, user?.last_name_ar].filter(Boolean).join(' ') || 'د. طبيب تجريبي', specialty: user?.specialty ?? 'General Dentistry', license_number: user?.employee_number || 'SCFHS-123456',
});

const sampleDate = '2026-12-03T09:00:00.000Z';

function sampleMedicalDocument(letterhead: Letterhead, user: AuthUser | null, bodyEn: string, bodyAr: string): VisitDocumentWithLetterhead {
  return {
    id: 'preview-medical-report', kind: 'medical_report', status: 'issued', number: 'MR-2026-00001', issued_at: sampleDate,
    branch_id: letterhead.branch?.id ?? 'preview-branch', patient: { id: 'preview-patient', name: 'Sara Ahmed', name_ar: 'سارة أحمد', patient_number: 'P-000123' },
    encounter: { id: 'preview-encounter', encounter_number: 'V-2026-00123', encounter_date: sampleDate, status: 'completed' },
    issuer: sampleIssuer(user), wording_confirmed: false, body_ar: bodyAr, body_en: bodyEn, patient_id_number: '1000000000',
    fixed_line: { en: 'This report is issued at the patient’s request.', ar: 'صدر هذا التقرير بناءً على طلب المريض.' }, cancelled: null,
    supersedes_id: null, superseded_by: null, created_at: sampleDate, letterhead,
  };
}

function sampleReviewNotice(letterhead: Letterhead, user: AuthUser | null, bodyEn: string, bodyAr: string): ReviewNotice {
  return {
    encounter: { id: 'preview-encounter', encounter_number: 'V-2026-00123', encounter_date: sampleDate, status: 'completed' },
    follow_up: { date: '2026-12-17T09:00:00.000Z', time: '12:00', reason: 'Routine follow-up', source: 'visit' },
    doctor: { id: user?.id ?? 'preview-doctor', name: sampleIssuer(user).name, name_ar: sampleIssuer(user).name_ar }, letterhead, body_en: bodyEn, body_ar: bodyAr,
  };
}

function PdfPreview({ template, bodyEn, bodyAr, user }: { template: VisitDocumentTemplate; bodyEn: string; bodyAr: string; user: AuthUser | null }) {
  const { t } = useTranslation();
  const [previewLanguage, setPreviewLanguage] = useState<'en' | 'ar'>('en');
  const [result, setResult] = useState<{ key: string; url: string } | { key: string; error: true } | null>(null);
  const previewKey = JSON.stringify([template.kind, previewLanguage, bodyEn, bodyAr]);
  useEffect(() => {
    let live = true;
    let objectUrl: string | null = null;
    const letterhead = sampleLetterhead(user);
    const body = { en: previewLanguage === 'en' ? bodyEn : '', ar: previewLanguage === 'ar' ? bodyAr : '' };
    const translators = { tEn: i18n.getFixedT('en'), tAr: i18n.getFixedT('ar') };
    const pdf = template.kind === 'medical_report'
      ? renderPdfBlob(<MedicalReport document={sampleMedicalDocument(letterhead, user, body.en, body.ar)} visitCancelled={false} logo={null} {...translators} language={previewLanguage} />)
      : renderPdfBlob(<ReviewNoticeReport notice={sampleReviewNotice(letterhead, user, body.en, body.ar)} logo={null} {...translators} language={previewLanguage} />);
    void pdf.then((blob) => {
      if (!live) return;
      objectUrl = URL.createObjectURL(blob);
      setResult({ key: previewKey, url: objectUrl });
    }).catch(() => live && setResult({ key: previewKey, error: true }));
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [template.kind, bodyEn, bodyAr, previewLanguage, previewKey, user]);

  const currentResult = result?.key === previewKey ? result : null;

  return (
    <section className="space-y-ds-2" aria-label={t('visitDocuments.wording.document_preview')}>
      <div>
        <div className="flex items-center gap-ds-2 text-sm font-semibold text-text"><Eye className="h-4 w-4" aria-hidden="true" />{t('visitDocuments.wording.document_preview')}</div>
        <p className="mt-ds-1 text-sm text-text-secondary">{t('visitDocuments.wording.sample_data_notice')}</p>
      </div>
      <SegmentedControl<'en' | 'ar'>
        name={`wording-${template.kind}-preview-language`}
        aria-label={t('visitDocuments.wording.preview_language')}
        value={previewLanguage}
        onChange={(value) => value && setPreviewLanguage(value)}
        options={[
          { value: 'en', label: t('visitDocuments.notice.english') },
          { value: 'ar', label: t('visitDocuments.notice.arabic') },
        ]}
      />
      <div className="overflow-hidden rounded-md border border-border bg-surface-subtle p-ds-2">
        {currentResult && 'error' in currentResult ? <p role="alert" className="p-ds-3 text-sm text-text-secondary">{t('visitDocuments.wording.preview_error')}</p>
          : currentResult ? <iframe title={t('visitDocuments.wording.document_preview')} src={currentResult.url} className="h-[min(78vh,900px)] w-full rounded bg-surface" />
            : <div className="flex h-48 items-center justify-center text-sm text-text-secondary">{t('common.loading')}</div>}
      </div>
    </section>
  );
}

export interface WordingCardProps {
  template: VisitDocumentTemplate;
  /** Visit Documents Confirm (the Owner). */
  canConfirm: boolean;
  /** The server's answer after a save or a confirmation. */
  onChange: (template: VisitDocumentTemplate) => void;
}

type Field = 'body_en' | 'body_ar';

/** One language's sample values for the preview - from the catalogue in that language, so both previews show at once. */
const sampleValues = (language: 'en' | 'ar'): Record<TemplatePlaceholder, string> => {
  const t = i18n.getFixedT(language);
  const read = (name: TemplatePlaceholder) => t(`visitDocuments.wording.sample.${name}`);
  return {
    patient_name: read('patient_name'),
    patient_id: read('patient_id'),
    doctor_name: read('doctor_name'),
    clinic_name: read('clinic_name'),
    date: read('date'),
    follow_up_date: read('follow_up_date'),
    statement: read('statement'),
  };
};

/**
 * v1.63.14 (MVP §29 VD7): one wording template - English and Arabic text, the placeholders to insert, a live preview with sample data and *Save* (which clears the confirmation).
 * The Owner confirms ("I confirm this wording has been reviewed"); until then every medical report carries the *Sample - wording not confirmed* mark. The medical report's
 * text must keep `{{statement}}`, where the doctor's own text goes - the server refuses a save without it and its message is shown on the field.
 */
export function WordingCard({ template, canConfirm, onChange }: WordingCardProps) {
  const { t, i18n: active } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const canWrite = can('visit_documents', 'wording');
  const toast = useToast();
  const [en, setEn] = useState(template.body_en);
  const [ar, setAr] = useState(template.body_ar);
  const [focus, setFocus] = useState<Field>('body_en');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'confirm' | null>(null);
  const [attested, setAttested] = useState(false);
  const [samplesReady, setSamplesReady] = useState(false);
  const refs = { body_en: useRef<HTMLTextAreaElement>(null), body_ar: useRef<HTMLTextAreaElement>(null) };

  // The previews show both languages whatever the interface language - both catalogues are loaded first.
  useEffect(() => {
    let live = true;
    void Promise.resolve(i18n.loadLanguages(['en', 'ar'])).then(() => live && setSamplesReady(true));
    return () => {
      live = false;
    };
  }, []);

  const dirty = en !== template.body_en || ar !== template.body_ar;
  const medical = template.kind === 'medical_report';
  const confirmedOn = template.confirmed_at ? new Date(template.confirmed_at).toLocaleDateString(dateLocale(active.language)) : null;

  const insert = (name: TemplatePlaceholder) => {
    if (!canWrite) return;
    const token = `{{${name}}}`;
    const field = refs[focus].current;
    const value = focus === 'body_en' ? en : ar;
    const start = field?.selectionStart ?? value.length;
    const end = field?.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${token}${value.slice(end)}`;
    if (focus === 'body_en') setEn(next);
    else setAr(next);
    // Put the caret after the inserted token once React has written the value.
    setTimeout(() => {
      refs[focus].current?.focus();
      refs[focus].current?.setSelectionRange(start + token.length, start + token.length);
    }, 0);
  };

  const save = async () => {
    setBusy('save');
    setErrors({});
    setError(null);
    try {
      const saved = await visitDocumentsApi.updateTemplate(template.kind, { body_en: en, body_ar: ar });
      onChange(saved);
      // The server trims the text - the drafts take what it kept, so the card is not left looking edited.
      setEn(saved.body_en);
      setAr(saved.body_ar);
      setAttested(false);
      toast.show({ variant: 'success', message: t('visitDocuments.wording.saved') });
    } catch (err) {
      if (isApiError(err)) {
        setErrors({ body_en: err.fieldErrors.body_en, body_ar: err.fieldErrors.body_ar });
        setError(err.message);
      } else setError(t('errors.unexpected'));
    } finally {
      setBusy(null);
    }
  };

  const confirm = async () => {
    setBusy('confirm');
    setError(null);
    try {
      onChange(await visitDocumentsApi.confirmTemplate(template.kind));
      setAttested(false);
      toast.show({ variant: 'success', message: t('visitDocuments.wording.confirmed_toast') });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(null);
    }
  };

  const preview = (language: 'en' | 'ar', text: string) => (samplesReady ? renderSample(text, sampleValues(language)) : '');

  return (
    <Card title={t(`visitDocuments.wording.kind.${template.kind}`)} data-testid={`wording-${template.kind}`}>
      <div className="space-y-ds-4">
        <div className="flex flex-wrap items-center gap-ds-2">
          {template.confirmed ? (
            <Badge variant="success">{confirmedOn ? t('visitDocuments.wording.confirmed_on', { date: confirmedOn }) : t('visitDocuments.wording.confirmed')}</Badge>
          ) : (
            <Badge variant="warning">{t(medical ? 'visitDocuments.wording.not_confirmed_report' : 'visitDocuments.wording.not_confirmed')}</Badge>
          )}
          {template.is_seed && <Badge variant="secondary">{t('visitDocuments.wording.starter')}</Badge>}
        </div>
        <p className="text-sm text-text-secondary">{t(`visitDocuments.wording.about.${template.kind}`)}</p>

        {error && <Alert variant="error">{error}</Alert>}

        <div className="space-y-ds-2">
          <p className="text-sm font-semibold text-text">{t('visitDocuments.wording.placeholders')}</p>
          <div className="flex flex-wrap gap-ds-2" role="group" aria-label={t('visitDocuments.wording.placeholders')}>
            {placeholdersFor(template.kind).map((name) => (
              <Chip key={name} onClick={() => insert(name)} title={t(`visitDocuments.wording.placeholder.${name}`)}>
                <span dir="ltr">{`{{${name}}}`}</span>
              </Chip>
            ))}
          </div>
          {medical && <p className="text-sm text-text-secondary">{t('visitDocuments.wording.statement_note')}</p>}
        </div>

        <div className="grid gap-ds-3 md:grid-cols-2">
          <Textarea readOnly={!canWrite}
            ref={refs.body_en}
            name={`wording-${template.kind}-en`}
            label={t('visitDocuments.wording.text_en')}
            dir="ltr"
            rows={9}
            maxLength={TEMPLATE_MAX}
            value={en}
            error={errors.body_en}
            onFocus={() => setFocus('body_en')}
            onChange={(e) => setEn(e.target.value)}
          />
          <Textarea readOnly={!canWrite}
            ref={refs.body_ar}
            name={`wording-${template.kind}-ar`}
            label={t('visitDocuments.wording.text_ar')}
            dir="rtl"
            rows={9}
            maxLength={TEMPLATE_MAX}
            value={ar}
            error={errors.body_ar}
            onFocus={() => setFocus('body_ar')}
            onChange={(e) => setAr(e.target.value)}
          />
        </div>

        <div className="grid gap-ds-3 md:grid-cols-2" aria-label={t('visitDocuments.wording.preview')}>
          <div className="rounded-md border border-border p-ds-3">
            <p className="mb-ds-1 text-sm font-semibold text-text-secondary">{t('visitDocuments.wording.preview_en')}</p>
            <p className="whitespace-pre-wrap text-md text-text" dir="ltr" data-testid={`wording-${template.kind}-preview-en`}>{preview('en', en)}</p>
          </div>
          <div className="rounded-md border border-border p-ds-3">
            <p className="mb-ds-1 text-sm font-semibold text-text-secondary">{t('visitDocuments.wording.preview_ar')}</p>
            <p className="whitespace-pre-wrap text-md text-text" dir="rtl" data-testid={`wording-${template.kind}-preview-ar`}>{preview('ar', ar)}</p>
          </div>
        </div>
        <PdfPreview template={template} bodyEn={preview('en', en)} bodyAr={preview('ar', ar)} user={user} />

        <div className="flex flex-wrap items-center gap-ds-3">
          {canWrite && <Button isLoading={busy === 'save'} disabled={!dirty} onClick={() => void save()}>
            <Save className="h-4 w-4" aria-hidden="true" />
            {t('visitDocuments.wording.save')}
          </Button>}
          <span className="text-sm text-text-secondary">{t('visitDocuments.wording.save_clears')}</span>
        </div>

        {canConfirm && (
          <div className="space-y-ds-2 border-t border-border pt-ds-3" data-testid={`wording-${template.kind}-confirm`}>
            {dirty && <p className="text-sm text-text-secondary">{t('visitDocuments.wording.save_first')}</p>}
            <Checkbox
              name={`wording-${template.kind}-attest`}
              label={t('visitDocuments.wording.attest')}
              checked={attested}
              disabled={dirty || template.confirmed}
              onChange={(e) => setAttested(e.target.checked)}
            />
            <Button variant="secondary" isLoading={busy === 'confirm'} disabled={!attested || dirty || template.confirmed} onClick={() => void confirm()}>
              <BadgeCheck className="h-4 w-4" aria-hidden="true" />
              {t('visitDocuments.wording.confirm')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

export default WordingCard;
