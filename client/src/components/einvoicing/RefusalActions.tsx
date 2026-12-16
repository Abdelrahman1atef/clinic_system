import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { EInvoiceFix } from '../../api/einvoicing';
import { usePermissions } from '../../hooks/usePermissions';
import { Button } from '../ui';

export interface RefusalActionsProps {
  fix: EInvoiceFix[];
  /** The patient of the refused invoice - the *Fix the patient file* button opens their file. */
  patientId: string | null;
  /** Called before the page changes (a dialog closes itself). */
  onLeave?: () => void;
}

/**
 * 063 T061 (spec FR-032): under a refused issue, the way forward as a button - the patient's file for a missing citizen ID, the e-invoicing page for the
 * certificate. *Admit unpaid* is not offered here: it belongs to the appointment on the Today board, which the refusal text names.
 */
export function RefusalActions({ fix, patientId, onLeave }: RefusalActionsProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const go = (path: string) => {
    onLeave?.();
    navigate(path);
  };
  const toPatient = fix.includes('patient_national_id') && patientId && can('patients', 'update');
  // #57: the certificate control goes to whoever may re-issue, not to whoever may look. The page's controls are all
  // `einvoicing:manage`, so offering it on read put a button in front of people whose next click could not work.
  const toCertificate = fix.includes('renew_certificate') && can('einvoicing', 'manage');
  if (!toPatient && !toCertificate) return null;
  return (
    <div className="flex flex-wrap gap-ds-2" data-testid="einvoice-refusal-actions">
      {toPatient && (
        <Button type="button" size="sm" variant="secondary" onClick={() => go(`/patients/${patientId}/edit`)}>
          {t('einvoicing.blockers.fix_patient')}
        </Button>
      )}
      {toCertificate && (
        <Button type="button" size="sm" variant="secondary" onClick={() => go('/admin/einvoicing')}>
          {t('einvoicing.blockers.open_einvoicing')}
        </Button>
      )}
    </div>
  );
}
