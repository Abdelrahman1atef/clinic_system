import type { TFunction } from 'i18next';
import type { ReportOrganizationHeader, ReportPatientHeader } from './builders';
import { ReportDocument, ReportSection } from './ReportDocument';
import { renderPdfBlob } from './pdf';

/**
 * 038 (MVP v1.34 §27.3 DM10, FR-021): the photo consent form to sign — the three separate choices in plain words, the
 * note that a published photograph may not be withdrawable, and signature lines; Arabic right to left.
 */
export interface PhotoConsentReportProps {
  patient: ReportPatientHeader;
  organization?: ReportOrganizationHeader | null;
  rtl: boolean;
  t: TFunction;
}

export const PhotoConsentReport = ({ patient, organization, rtl, t }: PhotoConsentReportProps) => {
  const box = (key: string) => ({ label: t(`derm.consent.${key}`), value: `[   ] ${t('derm.consent.yes')}      [   ] ${t('derm.consent.no')}` });
  return (
    <ReportDocument title={t('derm.report.consent_title')} patient={patient} organization={organization} rtl={rtl} clinicLetterhead>
      <ReportSection title={t('derm.report.consent_intro_title')} rtl={rtl} lines={[{ label: '', value: t('derm.report.consent_intro') }]} />
      <ReportSection
        title={t('derm.report.consent_choices')}
        rtl={rtl}
        lines={[
          box('clinical_record'),
          { label: '', value: t('derm.consent.clinical_record_hint') },
          box('teaching'),
          { label: '', value: t('derm.consent.teaching_hint') },
          box('publication'),
          { label: '', value: t('derm.consent.publication_hint') },
        ]}
      />
      <ReportSection title={t('derm.report.consent_withdraw_title')} rtl={rtl} lines={[{ label: '', value: t('derm.report.consent_withdraw') }]} />
      <ReportSection
        title={t('derm.report.signatures')}
        rtl={rtl}
        lines={[
          { label: t('derm.report.patient_signature'), value: '______________________' },
          { label: t('derm.report.clinician_signature'), value: '______________________' },
          { label: t('derm.report.date'), value: '____ / ____ / ________' },
        ]}
      />
    </ReportDocument>
  );
};

export const buildPhotoConsentBlob = (props: PhotoConsentReportProps) => renderPdfBlob(<PhotoConsentReport {...props} />);

export default PhotoConsentReport;
