/**
 * 021 research R4 (MVP v1.16 §7 rule 8): the patient hub's appointment parts — the next appointment and the five
 * upcoming ones — registered as summary sources (module import = registration). Appointments Read. v1.29 (audit
 * 2026-10-19, AUD-20, clinical continuity): on one patient's hub a doctor or assistant sees all of that patient's
 * appointments, whoever the provider — the own scope (§20 note a) keeps applying to lists, Today and reports.
 */
import * as repo from './appointment.repository';
import { isoDate, nowInZone, parseDate } from '../../shared/time';
import { personRef } from '../../shared/person';
import { registerSummarySource } from '../patient/patient.summary';

const PERMISSION = 'appointments:read';
const UPCOMING = 5;

const upcoming = async (patientId: string, organizationId: string, take: number) => {
  const timezone = (await repo.findOrganizationTimezone(organizationId))?.timezone ?? 'UTC';
  const today = parseDate(nowInZone(timezone).date);
  const rows = await repo.findUpcomingForPatient(patientId, organizationId, today, undefined, take);
  return rows.map((a) => ({
    id: a.id,
    appointment_number: a.appointment_number,
    date: isoDate(a.date),
    start_time: a.start_time,
    end_time: a.end_time,
    type: a.type,
    status: a.status,
    provider: personRef(a.provider),
  }));
};

registerSummarySource({
  key: 'next_appointment',
  permission: PERMISSION,
  load: async (patientId, organizationId) => (await upcoming(patientId, organizationId, 1))[0] ?? null,
});

registerSummarySource({
  key: 'upcoming_appointments',
  permission: PERMISSION,
  load: (patientId, organizationId) => upcoming(patientId, organizationId, UPCOMING),
});
