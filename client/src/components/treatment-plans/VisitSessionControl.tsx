import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as encountersApi from '../../api/encounters';
import { isApiError, isStaleWrite } from '../../api/client';
import { Alert, Badge, Button, useToast } from '../ui';

interface Props {
  encounterId: string;
  patientId: string;
  /** The plan the visit is a session of (`null` = none). */
  planId: string | null | undefined;
  /** An In-progress visit and Encounters Update — the link may be changed. */
  canChange: boolean;
  /** The patient's plans as the visit page already loaded them (only Accepted / In-progress ones are offered). */
  plans: treatmentPlansApi.PlanSummary[];
  onChanged: (visit: encountersApi.EncounterDetail) => void;
  /** Audit CLN-04 / T127: the visit's `updated_at` as the page read it - two people linking different plans from one read decide once. */
  expectedUpdatedAt?: string;
  /** The link was refused because someone else changed the visit since it was read (409) - the page offers the reload. */
  onStale?: () => void;
  /** Owner review 2026-10-31: the visit waits for the doctor's classification (the patient has an open plan the desk did not choose). */
  pending?: boolean;
}

/**
 * 056 (MVP v1.56 §9, FR-002 / FR-006; owner decision #10): the visit header's *Session 2 of 3 — TP-…* and the one-click *Session of TP-…*
 * for a visit that was not booked as one. Nothing extra is filled in; unlinking is refused by the server while the visit has work of
 * that plan. The consultation fee decided at the arrival is not changed by linking afterwards.
 */
export function VisitSessionControl({ encounterId, patientId, planId, canChange, plans, onChanged, expectedUpdatedAt, onStale, pending = false }: Props) {
  const { t } = useTranslation();
  const toast = useToast();
  const [plan, setPlan] = useState<treatmentPlansApi.PlanDetail | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!planId) {
      setPlan(null);
      return;
    }
    let cancelled = false;
    treatmentPlansApi
      .get(planId)
      .then((p) => {
        if (!cancelled) setPlan(p);
      })
      .catch(() => {
        if (!cancelled) setPlan(null);
      });
    return () => {
      cancelled = true;
    };
  }, [planId, patientId]);

  const change = async (next: string | null) => {
    setBusy(true);
    try {
      onChanged(await encountersApi.setTreatmentPlan(encounterId, next, expectedUpdatedAt));
    } catch (err) {
      // Audit CLN-04 / T127: a link made from a read someone else has since changed is refused - the page says so and offers the reload,
      // never a toast that leaves the person retrying the same stale version.
      if (isStaleWrite(err) && onStale) onStale();
      else toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
    }
  };

  const classify = async (body: Parameters<typeof encountersApi.classify>[1]) => {
    setBusy(true);
    try {
      onChanged(await encountersApi.classify(encounterId, body));
      toast.show({ variant: 'success', message: t('pendingClassification.done') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
    }
  };

  const open = plans.filter((p) => (p.status === 'accepted' || p.status === 'in_progress') && p.id !== planId);
  if (pending) {
    return (
      <div className="mb-ds-3" data-testid="visit-pending-classification">
        <Alert variant="warning">
          <p className="mb-ds-2 font-semibold">{t('pendingClassification.title')}</p>
          <p className="mb-ds-2">{t('pendingClassification.text')}</p>
          {canChange && (
            <span className="flex flex-wrap items-center gap-ds-2">
              {plans
                .filter((p) => p.status === 'accepted' || p.status === 'in_progress')
                .map((p) => (
                  <Button key={p.id} size="sm" variant="secondary" isLoading={busy} onClick={() => void classify({ as: 'treatment_session', treatment_plan_id: p.id })}>
                    {t('pendingClassification.as_session', { plan: p.plan_number })}
                  </Button>
                ))}
              <Button size="sm" variant="secondary" isLoading={busy} onClick={() => void classify({ as: 'consultation' })}>
                {t('pendingClassification.as_consultation')}
              </Button>
            </span>
          )}
        </Alert>
      </div>
    );
  }
  if (!planId && (!canChange || open.length === 0)) return null;

  const mine = plan?.sessions?.find((s) => s.encounter?.id === encounterId) ?? null;
  const total = plan?.sessions_total ?? null;
  return (
    <div className="mb-ds-3 space-y-ds-2" data-testid="visit-session">
      {planId && (
        <Alert variant="info">
          <span className="flex flex-wrap items-center gap-ds-2">
            <Badge variant="info">
              {mine?.number == null
                ? t('treatmentSessions.visit_plain')
                : total === null
                  ? t('treatmentSessions.label_plain', { number: mine.number })
                  : t('treatmentSessions.label', { number: mine.number, total: Math.max(total, mine.number) })}
            </Badge>
            {plan && <Link to={`/treatment-plans/${plan.id}`} className="font-semibold underline">{plan.plan_number}</Link>}
            {canChange && (
              <Button size="sm" variant="ghost" isLoading={busy} onClick={() => void change(null)}>
                {t('treatmentSessions.unlink')}
              </Button>
            )}
          </span>
        </Alert>
      )}
      {!planId &&
        open.map((p) => (
          <Button key={p.id} size="sm" variant="secondary" isLoading={busy} onClick={() => void change(p.id)}>
            {t('treatmentSessions.link_to', { plan: p.plan_number })}
          </Button>
        ))}
    </div>
  );
}
