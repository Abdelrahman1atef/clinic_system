import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import * as appointmentsApi from '../../api/appointments';
import { shortDay } from '../encounters/visitCategory';
import { Alert } from '../ui';

/**
 * 054 (MVP v1.54 §9 rule 23, FR-005 / FR-011, owner decision D4): the alert that tells the desk why a visit is a follow-up or a new
 * consultation — which consultation, with which doctor, how many follow-ups are used, until when. It informs; nothing here lets the
 * desk change the category (only the doctor's *Treatment finished* ends a window early). The server decides; nothing is computed here.
 */

/** The sentence for a basis, or `null` when there is nothing to explain (a first visit). */
export const followUpBasisText = (basis: appointmentsApi.FollowUpBasis | null | undefined, t: TFunction, arabic: boolean): string | null => {
  if (!basis || basis.reason === 'first_visit' || !basis.anchor) return null;
  const doctor = (arabic ? basis.anchor.provider?.name_ar : basis.anchor.provider?.name) ?? t('followUpBasis.doctor_fallback');
  const params = {
    date: shortDay(basis.anchor.date, arabic),
    doctor,
    until: basis.window_ends_on ? shortDay(basis.window_ends_on, arabic) : '',
    used: basis.used,
    allowed: basis.allowed ?? 0,
  };
  if (basis.reason === 'in_window') return t(basis.allowed === null ? 'followUpBasis.in_window_unlimited' : 'followUpBasis.in_window', params);
  if (basis.reason === 'allowance_used' && basis.allowed === 1) return t('followUpBasis.allowance_used_one', params);
  return t(`followUpBasis.${basis.reason}`, params);
};

/** The Today card's chip: *Follow-up 1/2* or *New consultation*, the reason in its title; `null` for a first visit. */
export const followUpChipOf = (
  category: appointmentsApi.VisitCategory | null | undefined,
  basis: appointmentsApi.FollowUpBasis | null | undefined,
  t: TFunction,
  arabic: boolean
): { label: string; title: string; variant: 'info' | 'warning' } | null => {
  // Owner review 2026-10-31: no fee and no exemption until the doctor classifies the visit; a session has its own chip.
  if (category === 'pending_classification') return { label: t('pendingClassification.chip'), title: t('pendingClassification.hint'), variant: 'warning' };
  if (category === 'treatment_session') return null;
  const title = followUpBasisText(basis, t, arabic);
  if (!basis || !category || !title) return null;
  if (category === 'follow_up') {
    return {
      label: basis.allowed === null ? t('today.follow_up_chip.follow_up_unlimited') : t('today.follow_up_chip.follow_up', { used: basis.used, allowed: basis.allowed }),
      title,
      variant: 'info',
    };
  }
  return { label: t('today.follow_up_chip.new'), title, variant: 'warning' };
};

export function FollowUpBasisNote({ basis, className }: { basis: appointmentsApi.FollowUpBasis | null | undefined; className?: string }) {
  const { t, i18n } = useTranslation();
  const text = followUpBasisText(basis, t, i18n.language === 'ar');
  if (!text || !basis) return null;
  return (
    <div data-testid="follow-up-basis">
      <Alert variant={basis.reason === 'in_window' ? 'info' : 'warning'} className={className}>
        {text}
      </Alert>
    </div>
  );
}

/** The same alert for a patient, a doctor and a day, asked of the server (the appointment dialog's check-in, where no card is at hand). */
export function LiveFollowUpNote({ patientId, providerId, date, className }: { patientId: string; providerId: string; date: string; className?: string }) {
  const [basis, setBasis] = useState<appointmentsApi.FollowUpBasis | null>(null);
  useEffect(() => {
    let cancelled = false;
    appointmentsApi
      .visitCategory({ patient_id: patientId, provider_id: providerId, date })
      .then((info) => {
        if (!cancelled) setBasis(info.follow_up_basis ?? null);
      })
      .catch(() => {
        if (!cancelled) setBasis(null);
      });
    return () => {
      cancelled = true;
    };
  }, [patientId, providerId, date]);
  return <FollowUpBasisNote basis={basis} className={className} />;
}
