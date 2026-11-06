import type { TFunction } from 'i18next';
import type { PlanSessionLabel } from '../../api/appointments';

/**
 * 056 (MVP v1.56 FR-006) / todo-later 475: the words for an appointment that is a session of an open treatment plan - *Session 2 of 3 planned*, or *Session 2* when the plan has
 * no estimate - or `null` for any other appointment (and for a session whose number is not known). The one place the Today card, the appointment dialog, the list and the
 * calendar take them from; the server attaches `plan_session` to every appointment list in one batched read.
 */
export const planSessionText = (session: PlanSessionLabel | null | undefined, t: TFunction): string | null => {
  if (!session || session.number === null) return null;
  return session.of === null ? t('treatmentSessions.chip_plain', { number: session.number }) : t('treatmentSessions.chip', { number: session.number, total: session.of });
};
