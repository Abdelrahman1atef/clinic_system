import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import type { ReportPatientHeader } from '../../reports/builders';
import { ReportMenu } from '../reports/ReportMenu';
import { printPdf } from './reportHeaders';
import { buildPatientStatementBlob } from './statementPdf';

export interface VisitStatementButtonProps {
  /** The visit's patient (the statement is about them). */
  patient: ReportPatientHeader;
  encounterId: string;
  /** A cancelled visit bills nothing: no button. */
  cancelled?: boolean;
}

/**
 * v1.63.11 (MVP §12 rule 45): *Patient statement* in the visit's billing area, for anyone with Invoices Read — the same statement as the Billing
 * tab's, with this visit's row marked by a star, so nobody has to open the patient's file. A doctor's copy holds their own tables only.
 */
export function VisitStatementButton({ patient, encounterId, cancelled = false }: VisitStatementButtonProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  if (cancelled || !can('invoices', 'read')) return null;

  const build = () => buildPatientStatementBlob({ patient, organization: user?.organization, t, language: i18n.language, highlightVisitId: encounterId });
  return (
    <div className="mt-ds-3 flex justify-end" data-testid="visit-statement">
      <ReportMenu
        label={t('billing.patient_statement')}
        kind="statement"
        patientId={patient.id}
        encounterId={encounterId}
        fileName={`statement-${patient.patient_number}.pdf`}
        buildPdfBlob={build}
        onPrint={() => void printPdf(build).catch(() => undefined)}
      />
    </div>
  );
}

export default VisitStatementButton;
