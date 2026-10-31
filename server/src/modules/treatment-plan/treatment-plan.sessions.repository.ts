/**
 * 056 (MVP v1.56 §8, §9, §11): the reads and the one write behind treatment sessions. Split from `treatment-plan.repository.ts`
 * (constitution VI: still the only place Prisma is used for plans).
 */
import prisma from '../../config/db';

const NAME_SELECT = { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } as const;

/** The plan as the session link check needs it (any plan of the organisation). */
export const findPlanRef = (id: string, organization_id: string) =>
  prisma.treatmentPlan.findFirst({
    where: { id, branch: { organization_id } },
    select: { id: true, plan_number: true, status: true, patient_id: true, expected_session_count: true, session_count_reason: true },
  });

export interface SessionCountUpdate {
  expected_session_count: number | null;
  session_count_reason: string | null;
  session_count_changed_at: Date;
  session_count_changed_by: string;
}

export const updateSessionCount = (id: string, data: SessionCountUpdate) => prisma.treatmentPlan.update({ where: { id }, data, select: { id: true } });

/** The visits (not cancelled) and the appointments linked to these plans, with what a session row shows. */
export const findSessionRows = async (plan_ids: string[], organization_id: string) => {
  const [encounters, appointments] = await Promise.all([
    prisma.encounter.findMany({
      where: { treatment_plan_id: { in: plan_ids }, status: { not: 'cancelled' }, branch: { organization_id } },
      orderBy: [{ encounter_date: 'asc' }, { start_time: 'asc' }, { id: 'asc' }],
      select: {
        id: true, encounter_number: true, status: true, encounter_date: true, start_time: true, treatment_plan_id: true, appointment_id: true,
        provider: { select: NAME_SELECT },
        procedures: {
          where: { status: { not: 'cancelled' } },
          orderBy: { created_at: 'asc' },
          select: { id: true, name: true, tooth_number: true, status: true, treatment_plan_id: true },
        },
      },
    }),
    prisma.appointment.findMany({
      where: { treatment_plan_id: { in: plan_ids }, branch: { organization_id } },
      orderBy: [{ date: 'asc' }, { start_time: 'asc' }, { id: 'asc' }],
      select: { id: true, status: true, date: true, start_time: true, treatment_plan_id: true, provider: { select: NAME_SELECT } },
    }),
  ]);
  return { encounters, appointments };
};

export type SessionRows = Awaited<ReturnType<typeof findSessionRows>>;

/** The plan each of these appointments is a session of (the Today board's card field). */
export const findAppointmentPlans = (ids: string[]) =>
  prisma.appointment.findMany({ where: { id: { in: ids }, treatment_plan_id: { not: null } }, select: { id: true, treatment_plan_id: true } });

/** The plan number of each plan (card chips). */
export const findPlanNumbers = (ids: string[]) => prisma.treatmentPlan.findMany({ where: { id: { in: ids } }, select: { id: true, plan_number: true, expected_session_count: true } });

/** FR-002: the first plan a visit records work for becomes its plan (later plans stay linked through their procedures only). */
export const linkEncounterIfUnset = (encounter_id: string, treatment_plan_id: string) =>
  prisma.encounter.updateMany({ where: { id: encounter_id, treatment_plan_id: null }, data: { treatment_plan_id } });
