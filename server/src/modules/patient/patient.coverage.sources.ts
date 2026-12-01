/**
 * 021 US19 (MVP v1.16 §7 rule 13, §6 rule 12, §8 rule 18; research R34): where the patient's coverage shows outside
 * its own routes, registered on import (`patient.routes.ts`) like every other module's sources:
 * - the hub summary's `coverage` key (the header's file-type chip) — the current coverage, `null` for cash;
 * - the Today board's `coverage` card field — file type, company and the card's status on the board's day;
 * - the bell's `coverage_expired` / `coverage_expiring` alerts — insurance cards expired or expiring within 30 days of
 *   patients booked in the next 7 days (Patients Read; a reader of their own appointments only sees their patients).
 */
import { coverageStatus, EXPIRING_WITHIN_DAYS } from '../../shared/coverage';
import { personRef } from '../../shared/person';
import { addDays, isoDate, parseDate } from '../../shared/time';
import { registerTodayCardField } from '../appointment/appointment.today';
import { alertScopeOf, registerAlertSource, type AlertItem } from '../user/user.alerts';
import { registerSummarySource } from './patient.summary';
import { organizationToday, toCoverage } from './patient.coverage.service';
import * as repo from './patient.coverage.repository';

/** MVP v1.16 §6 rule 12: the bell looks at the patients booked from today through this many days ahead. */
export const COVERAGE_ALERT_BOOKED_DAYS = 7;

registerSummarySource({
  key: 'coverage',
  permission: 'patients:read',
  load: async (patientId, organizationId) => {
    const row = await repo.findCurrent(patientId);
    return row ? toCoverage(row, await organizationToday(organizationId)) : null;
  },
});

registerTodayCardField({
  key: 'coverage',
  fallback: null,
  load: async (appointments) => {
    const day = appointments[0]?.date;
    if (!day) return new Map();
    const rows = await repo.findOnForPatients([...new Set(appointments.map((a) => a.patient_id))], parseDate(day));
    const byPatient = new Map(rows.map((row) => [row.patient_id, row]));
    const values = new Map<string, unknown>();
    for (const appointment of appointments) {
      const row = byPatient.get(appointment.patient_id);
      if (!row) continue;
      values.set(appointment.id, {
        file_type: row.file_type,
        company: row.insurance_company,
        status: coverageStatus(row.card_expiry ? isoDate(row.card_expiry) : null, appointment.date),
      });
    }
    return values;
  },
});

registerAlertSource({
  kind: 'coverage',
  permission: 'patients:read',
  load: async (viewer) => {
    const ownAppointments = viewer.permissions.has('appointments:read') && alertScopeOf(viewer, 'appointments:read') === 'own';
    const rows = await repo.findCardsDueForBooked({
      organization_id: viewer.organization_id,
      from: parseDate(viewer.today),
      to: parseDate(addDays(viewer.today, COVERAGE_ALERT_BOOKED_DAYS)),
      expiryUntil: parseDate(addDays(viewer.today, EXPIRING_WITHIN_DAYS)),
      providerId: ownAppointments ? viewer.id : undefined,
    });
    return rows.map((row): AlertItem => {
      const date = isoDate(row.card_expiry as Date);
      const expired = coverageStatus(date, viewer.today) === 'expired';
      const patient = personRef(row.patient);
      return {
        kind: expired ? 'coverage_expired' : 'coverage_expiring',
        severity: expired ? 'danger' : 'warning',
        title_key: expired ? 'alerts.coverage_expired' : 'alerts.coverage_expiring',
        params: {
          name: patient.name,
          name_ar: patient.name_ar,
          date,
          company: row.insurance_company?.name ?? null,
          company_ar: row.insurance_company?.name_ar ?? null,
          patient_id: row.patient_id,
        },
        link: `/patients/${row.patient_id}?coverage=1`,
      };
    });
  },
});
