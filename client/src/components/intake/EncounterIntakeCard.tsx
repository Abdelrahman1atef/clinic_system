import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity } from 'lucide-react';
import type { EncounterStatus } from '../../api/encounters';
import { intakeApi, type Intake } from '../../api/intake';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Button, Card, Skeleton } from '../ui';
import { NotInPlanNotice } from '../plan/NotInPlanNotice';
import { IntakeDialog } from './IntakeDialog';
import { IntakeValues } from './IntakeValues';
import { canRecordInVisit } from './intake';

export interface EncounterIntakeCardProps {
  encounter: { id: string; status: EncounterStatus; patient: { id: string; first_name: string; last_name: string } };
  /** Held by the page: the visit summary shows the same intake. */
  intake: Intake | null;
  onChange: (intake: Intake | null) => void;
  /** 064 (MVP v1.63.10 §9 rule 16): the visit's compact reading (dense values, notes and recorder behind a disclosure). One loader and one editor either way. */
  compact?: boolean;
  title?: string;
}

/**
 * contracts/ui.md §4 — the *Intake* card of the visit's *Complaint* step. It loads the visit's intake with the page
 * (an intake recorded on the appointment is already there: SC-002) and never touches a step mark or a warning.
 */
export function EncounterIntakeCard({ encounter, intake, onChange, compact = false, title }: EncounterIntakeCardProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    intakeApi
      .getForEncounter(encounter.id)
      .then((data) => {
        if (live) onChange(data);
      })
      .catch((err: unknown) => {
        if (live) setError(isApiError(err) ? err.message : i18n.t('intake.load_failed'));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
    // Keyed on the visit only: a language switch or a new `onChange` identity must not reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encounter.id]);

  const canRecord = !loading && !error && canRecordInVisit(can, encounter);

  return (
    <Card
      title={title ?? t('intake.title')}
      padding={compact ? 'none' : 'md'}
      className={compact ? 'p-ds-4' : undefined}
      actions={
        canRecord && (
          <Button size="sm" variant="secondary" onClick={() => setDialogOpen(true)}>
            <Activity className="h-4 w-4" aria-hidden="true" />
            {intake ? t('intake.edit') : t('intake.record')}
          </Button>
        )
      }
    >
      <NotInPlanNotice module="core.intake" className="mb-ds-3" />
      {loading ? (
        <>
          <span className="sr-only">{t('common.loading')}</span>
          <div className="flex flex-col gap-ds-2" aria-hidden="true"><Skeleton /><Skeleton /></div>
        </>
      ) : error ? (
        <Alert variant="error">{error}</Alert>
      ) : intake ? (
        <IntakeValues intake={intake} compact={compact} />
      ) : (
        <p className="text-md text-text-secondary">{t('intake.none')}</p>
      )}

      <IntakeDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        target={{ kind: 'encounter', id: encounter.id }}
        patient={{ id: encounter.patient.id, name: `${encounter.patient.first_name} ${encounter.patient.last_name}` }}
        initial={intake}
        onSaved={onChange}
      />
    </Card>
  );
}

export default EncounterIntakeCard;
