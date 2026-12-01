import { forbidden } from '../../shared/errors';
import { registerClinicalHooks } from '../../shared/clinical-hooks';
import * as dentalService from './dental.service';
import * as permissionService from '../permission/permission.service';
import { removeChartWorkWithin } from './dental.repository';

registerClinicalHooks({
  // Research R2: every encounter is dental in the MVP — ensure the chart exists as soon as one opens.
  onEncounterOpened: ({ encounter, actor }) =>
    dentalService.ensureChart(encounter.patient_id, actor, { source: 'hook', reason: `encounter:${encounter.id}` }).then(() => undefined),

  // `resolves_condition_ids` additionally requires dental_chart:write (spec §10 endpoint table).
  beforeProcedureSave: async (ctx) => {
    const resolves = (ctx.dental?.resolves_condition_ids as string[] | undefined) ?? [];
    if (resolves.length > 0) {
      const perms = await permissionService.effectivePermissions(ctx.actor.id);
      const grant = perms?.find((p) => p.resource === 'dental_chart' && p.action === 'write');
      if (!grant) throw forbidden();
    }
    // 021 US6: rule 19's contradictions go back to the caller with the saved procedure.
    const warnings = await dentalService.validateBeforeProcedureSave(ctx);
    return warnings.length ? { warnings } : undefined;
  },

  onProcedureSaved: (ctx) => dentalService.reconcileProcedure(ctx),
  onProcedureRemoved: ({ tx, procedure }) => removeChartWorkWithin(tx, procedure.id),
});
