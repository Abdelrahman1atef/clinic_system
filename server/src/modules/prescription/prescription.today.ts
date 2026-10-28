/**
 * 053 phase 1b (MVP v1.51 §8, §28 RX16) — the Today board's `prescriptions_ready`: the issued prescriptions of each card's visit
 * (number and id), the front desk's *Prescription ready* chip with *Print* and *Send*. Only for Prescriptions Print holders; one
 * without Prescriptions Read (the Receptionist) sees today's cards only (another day's board shows none — RX16), and only the
 * cards of the board's branch (the board is already one of her branches). Registered as a board card field (module import =
 * registration); the values stay behind the prescription routes and their own permissions.
 */
import { dateInZone } from '../../shared/time';
import { registerTodayCardField } from '../appointment/appointment.today';
import * as permissionService from '../permission/permission.service';
import * as repo from './prescription.repository';

registerTodayCardField({
  key: 'prescriptions_ready',
  fallback: null,
  load: async (appointments, actor) => {
    const held = (await permissionService.effectivePermissions(actor.id)) ?? [];
    const has = (action: string) => held.some((p) => p.resource === 'prescriptions' && p.action === action);
    if (!has('print')) return new Map();
    const today = has('read') ? null : dateInZone(new Date(), await repo.findTimezone(actor.organization_id));
    const cards = appointments.filter((a) => a.encounter_id && (today === null || a.date === today));
    const rows = await repo.issuedForEncounters(cards.map((a) => a.encounter_id as string), actor.organization_id);
    const values = new Map<string, { id: string; number: string | null }[]>();
    for (const card of cards) {
      const ready = rows.filter((r) => r.encounter_id === card.encounter_id).map((r) => ({ id: r.id, number: r.number }));
      if (ready.length > 0) values.set(card.id, ready);
    }
    return values;
  },
});
