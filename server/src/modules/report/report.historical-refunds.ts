import { amount } from '../../shared/currency-context';
import { forbidden } from '../../shared/errors';
import * as audit from '../audit/audit.service';
import { historicalRefunds } from './report.repository';
import type { ReportHandler } from './report.controller';
import { resolveFilters } from './report.service';

export const reviewHistoricalRefunds: ReportHandler = async (query, actor, scope, io) => {
  if (scope !== 'all' && scope !== 'financial') throw forbidden();
  const { context, filters } = await resolveFilters(query, actor, scope);
  const branches = filters.branch_id ? [filters.branch_id] : undefined;
  const { from, to } = filters;
  const skip = query.skip ?? 0;
  const take = query.take ?? 25;
  const result = await historicalRefunds(actor.organization_id, branches, { from, to, timezone: context.timezone }, skip, take);
  const items = result.items.map((row) => ({
    ...row,
    amount: amount(row.amount),
    patient_balance_before: row.patient_balance_before === null ? null : amount(row.patient_balance_before),
    patient_balance_after: row.patient_balance_after === null ? null : amount(row.patient_balance_after),
    current_outstanding: amount(row.current_outstanding),
  }));
  await audit.record({
    organization_id: actor.organization_id, branch_id: filters.branch_id ?? actor.branch_id, user_id: actor.id,
    action: 'read', entity_type: 'report', entity_id: actor.organization_id, description: 'report.historical_refund_debt',
    changes: { period: { before: null, after: { from, to } } },
    ip_address: io.meta.ip_address, user_agent: io.meta.user_agent,
  });
  return { kind: 'json', data: { items, total: result.total, skip, take, currency: context.currency } };
};
