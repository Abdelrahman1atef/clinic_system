/**
 * 021 research R6 (MVP v1.16 §7 rule 10): the chart's part of a tooth's history, registered as a tooth-history source
 * (module import = registration) — the tooth record's status changes from its audit trail, each condition with its
 * status changes, and the procedures on the tooth. A primary tooth and its permanent successor are one site: both
 * teeth's records are listed, each carrying its own `tooth_number` (§21 hub edge case 4).
 */
import * as repo from './dental.repository';
import * as auditService from '../audit/audit.service';
import { personRef } from '../../shared/person';
import { toothSiteNumbers } from '../../shared/teeth';
import { registerToothHistorySource, type ToothHistoryEntry } from '../patient/patient.tooth-history';

/** Tooth-record fields whose changes belong to the history (021 US6: the missing-tooth detail; US7: chart mobility and the
 * orthodontic markers — FR-047, listed even while the chart's ortho layer is hidden). */
const TOOTH_FIELDS = ['status', 'missing_detail', 'mobility', 'ortho_appliance', 'ortho_drift', 'ortho_vertical', 'ortho_rotated'] as const;

type Change = { before: unknown; after: unknown };
type Trail = Awaited<ReturnType<typeof auditService.updateHistory>>;
type VisitRef = { id: string; encounter_number: string };

/** Audit entries written by the procedure hooks carry `procedure:<id>` (dental.service applyStatusRule / reconcileProcedure). */
const PROCEDURE_CAUSE = /^procedure:([0-9a-f-]{36})$/i;
const causeOf = (description: string) => PROCEDURE_CAUSE.exec(description)?.[1] ?? null;

const visitSource = (visit: VisitRef) => ({ type: 'encounter', id: visit.id, number: visit.encounter_number });

const changesOf = (row: Trail[number]) => (row.changes && typeof row.changes === 'object' ? (row.changes as Record<string, Change>) : null);

registerToothHistorySource({
  key: 'dental',
  kinds: ['status', 'conditions', 'procedures'],
  permission: 'dental_chart:read',
  load: async (patientId, organizationId, toothNumber, _viewer, kinds) => {
    const wants = (kind: string) => !kinds || kinds.includes(kind);
    const chart = await repo.findChartOfPatient(patientId, organizationId);
    if (!chart) return [];
    const numbers = toothSiteNumbers(toothNumber);
    const teeth = await repo.findTeethOfChart(chart.id, numbers);
    const numberOf = new Map(teeth.map((tooth) => [tooth.id, tooth.tooth_number]));
    const toothIds = teeth.map((tooth) => tooth.id);

    const [toothTrail, conditions, procedures] = await Promise.all([
      wants('status') ? auditService.updateHistory(organizationId, 'tooth_record', toothIds) : ([] as Trail),
      wants('conditions') ? repo.findConditionsOfTeeth(toothIds) : [],
      wants('procedures') ? repo.findToothProceduresTouching(chart.id, numbers) : [],
    ]);
    const conditionTrail = conditions.length ? await auditService.updateHistory(organizationId, 'tooth_condition', conditions.map((c) => c.id)) : [];

    // An entry a procedure caused links to that procedure's visit.
    const causes = [...new Set([...toothTrail, ...conditionTrail].map((row) => causeOf(row.description)).filter((id): id is string => !!id))];
    const visits = new Map((causes.length ? await repo.findProcedureVisits(causes) : []).map((p) => [p.id, p.encounter]));
    const causedVisit = (description: string) => {
      const visit = visits.get(causeOf(description) ?? '');
      return visit ? visitSource(visit) : null;
    };

    const entries: ToothHistoryEntry[] = [];

    for (const row of toothTrail) {
      const changes = changesOf(row);
      const kept = Object.fromEntries(TOOTH_FIELDS.filter((field) => changes && field in changes).map((field) => [field, changes![field]]));
      if (Object.keys(kept).length === 0) continue;
      entries.push({
        kind: 'status',
        occurred_at: row.created_at.toISOString(),
        source: causedVisit(row.description) ?? { type: 'tooth', id: row.entity_id },
        data: { tooth_number: numberOf.get(row.entity_id) ?? toothNumber, changes: kept, by: row.user ? personRef(row.user) : null },
      });
    }

    const trailOf = new Map<string, Trail>();
    for (const row of conditionTrail) trailOf.set(row.entity_id, [...(trailOf.get(row.entity_id) ?? []), row]);

    for (const c of conditions) {
      const base = {
        tooth_number: numberOf.get(c.tooth_record_id) ?? toothNumber,
        condition_id: c.id, condition: c.condition, surfaces: c.surfaces, severity: c.severity, status: c.status, description: c.description,
        // 021 US5 (FR-035): the history names the detail too.
        detail: c.detail, lesion_type: c.lesion_type, surface_details: c.surface_details, secondary: c.secondary, under_crown: c.under_crown,
      };
      entries.push({
        kind: 'conditions',
        occurred_at: c.diagnosed_at.toISOString(),
        source: c.encounter ? visitSource(c.encounter) : { type: 'tooth_condition', id: c.id },
        data: { ...base, event: 'recorded' },
      });

      let treatedRecorded = false;
      for (const row of trailOf.get(c.id) ?? []) {
        const changes = changesOf(row);
        // Resolutions by a procedure recorded before 021 carry no `changes`: the only update a procedure makes is "treated".
        const change = changes?.status ?? (!changes && causeOf(row.description) ? { before: null, after: 'treated' } : null);
        if (!change) continue;
        if (change.after === 'treated') treatedRecorded = true;
        entries.push({
          kind: 'conditions',
          occurred_at: row.created_at.toISOString(),
          source: causedVisit(row.description) ?? { type: 'tooth_condition', id: c.id },
          data: { ...base, event: 'status_changed', from: change.before ?? null, to: change.after },
        });
      }
      // A condition treated without a trail entry for it still shows when it was treated.
      if (c.status === 'treated' && c.resolved_at && !treatedRecorded) {
        entries.push({
          kind: 'conditions',
          occurred_at: c.resolved_at.toISOString(),
          source: { type: 'tooth_condition', id: c.id },
          data: { ...base, event: 'status_changed', from: null, to: 'treated' },
        });
      }
    }

    for (const row of procedures) {
      // 021 US14: an imported procedure (clinical_import_id set, procedure_id null) has no catalogue link yet.
      if (!row.procedure) continue;
      const covered = !numbers.includes(row.tooth_record.tooth_number);
      entries.push({
        kind: 'procedures',
        occurred_at: row.performed_at.toISOString(),
        source: visitSource(row.procedure.encounter),
        data: {
          tooth_number: covered ? toothNumber : row.tooth_record.tooth_number,
          procedure_id: row.procedure.id, name: row.procedure.name, kind: row.kind, surfaces: row.surfaces, material: row.material, shade: row.shade,
          // 021 US6: the structured material, the pin and the teeth spanning work covers.
          material_code: row.material_code, parapulpal_pin: row.parapulpal_pin, covered_teeth: row.covered_teeth,
          status: row.procedure.status, provider: personRef(row.procedure.provider), covered,
        },
      });
    }

    return entries;
  },
});
