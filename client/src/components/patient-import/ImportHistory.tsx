import { useTranslation } from 'react-i18next';
import type * as patientImportsApi from '../../api/patient-imports';
import { Badge, Button, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, type BadgeVariant } from '../ui';

export interface ImportHistoryProps {
  items: readonly patientImportsApi.PatientImportSummary[];
  onUndo: (id: string) => void;
}

const STATUS_VARIANT: Record<patientImportsApi.PatientImportStatus, BadgeVariant> = {
  previewed: 'info',
  applying: 'info',
  applied: 'success',
  discarded: 'secondary',
  undone: 'warning',
  failed: 'danger',
};

/** 026 US5 (contracts/ui.md *Patient import* History): past imports — status, counts, by whom, with *Undo* while allowed. */
export function ImportHistory({ items, onUndo }: ImportHistoryProps) {
  const { t, i18n } = useTranslation();
  const branchName = (branch: patientImportsApi.BranchRef) => (i18n.language.startsWith('ar') && branch.name_ar ? branch.name_ar : branch.name);

  return (
    <TableCard title={t('patient_import.history.title')}>
      <Table>
        <TableHead>
          <TableRow>
            <TableHeaderCell>{t('patient_import.history.date')}</TableHeaderCell>
            <TableHeaderCell>{t('patient_import.history.file')}</TableHeaderCell>
            <TableHeaderCell>{t('patient_import.history.branch')}</TableHeaderCell>
            <TableHeaderCell>{t('patient_import.history.status')}</TableHeaderCell>
            <TableHeaderCell>{t('patient_import.history.counts')}</TableHeaderCell>
            <TableHeaderCell>{t('patient_import.history.by')}</TableHeaderCell>
            <TableHeaderCell align="end">{t('patients.action')}</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {items.length === 0 ? (
            <TableEmpty message={t('patient_import.history.empty')} colSpan={7} />
          ) : (
            items.map((imp) => (
              <TableRow key={imp.id} data-testid={`import-history-${imp.id}`}>
                <TableCell dir="ltr">{imp.created_at.slice(0, 10)}</TableCell>
                <TableCell>{imp.file_name}</TableCell>
                <TableCell>{branchName(imp.branch)}</TableCell>
                <TableCell>
                  <Badge variant={STATUS_VARIANT[imp.status]}>{t(`patient_import.status.${imp.status}`)}</Badge>
                  {imp.status === 'failed' && (
                    <p className="mt-1 text-xs text-secondary" data-testid={`import-failure-${imp.id}`}>
                      {t(`patient_import.failure.${imp.failure_reason ?? 'unknown'}`, { defaultValue: t('patient_import.failure.unknown') })}
                    </p>
                  )}
                </TableCell>
                <TableCell>
                  {t('patient_import.history.counts_value', { created: imp.created_count, skipped: imp.skipped_count, refused: imp.refused_count })}
                </TableCell>
                <TableCell>{imp.created_by.name}</TableCell>
                <TableCell align="end">
                  {imp.can_undo && (
                    <Button size="sm" variant="secondary" onClick={() => onUndo(imp.id)}>
                      {t('patient_import.history.undo')}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </TableCard>
  );
}

export default ImportHistory;
