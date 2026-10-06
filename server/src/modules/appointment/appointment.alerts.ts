/**
 * 021 research R32 (MVP v1.16 §6 rule 12): the bell's `waiting` alerts — the caller's own patients checked in today
 * (the organisation's day) and waiting for them. Providers with Appointments Read only; each alert leads to the Today
 * board, where the visit is started. Registered on import (module import = registration).
 */
import { personRef } from '../../shared/person';
import { parseDate } from '../../shared/time';
import { registerAlertSource, type AlertItem } from '../user/user.alerts';
import * as repo from './appointment.repository';

/** Waiting longer than this turns the alert into a warning — the Today board's timer threshold (client `todayGroups.ts`). */
export const WAITING_WARNING_MINUTES = 20;

registerAlertSource({
  kind: 'waiting',
  permission: 'appointments:read',
  providersOnly: true,
  load: async (viewer) => {
    const rows = await repo.findWaitingForProvider(viewer.organization_id, viewer.id, parseDate(viewer.today));
    const now = Date.now();
    return rows.map((row): AlertItem => {
      const minutes = row.check_in_time ? Math.max(0, Math.floor((now - row.check_in_time.getTime()) / 60_000)) : 0;
      const patient = personRef(row.patient);
      return {
        kind: 'waiting',
        severity: minutes > WAITING_WARNING_MINUTES ? 'warning' : 'info',
        title_key: 'alerts.waiting',
        params: { name: patient.name, name_ar: patient.name_ar, minutes, appointment_id: row.id },
        link: '/today',
      };
    });
  },
});
