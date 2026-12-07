/**
 * 025 research R3 (MVP v1.20 §15 *Reporting Amendment* definition *Attribution*, rule 16; §12 rule 25 as amended):
 * classified invoices belong to their recorded financial-provider snapshot. Unclassified legacy invoices use the historic precedence:
 * encounter provider, else treatment-plan provider, else (037, MVP v1.33 §12 rule 32 — check-in invoice) appointment provider;
 * otherwise no provider. A payment, refund or credit note follows its invoice.
 *
 * This is the Prisma form, used by `billing.repository.ts` (*My income*). The SQL twin —
 * `COALESCE(e.provider_id, tp.provider_id, ap.provider_id)` over `LEFT JOIN encounters e` / `treatment_plans tp` / `appointments ap` — lives in
 * `report.repository.ts`; `tests/reports/attribution-parity.test.ts` pins the two together.
 */
import type { Prisma } from '@prisma/client';

/**
 * Invoices attributed to `providerId`: its visit's provider, or — with no visit — its treatment plan's provider, or — with neither —
 * its appointment's provider (a check-in invoice, 037). The SQL twin uses a CASE on the invoice attribution source plus this legacy
 * precedence; see `report.repository.ts`.
 */
export const attributedTo = (providerId: string): Prisma.InvoiceWhereInput => ({
  OR: [
    { financial_provider_source: { not: null }, financial_provider_id: providerId },
    {
      financial_provider_source: null,
      OR: [
        { encounter: { provider_id: providerId } },
        { encounter_id: null, treatment_plan: { provider_id: providerId } },
        { encounter_id: null, treatment_plan_id: null, appointment: { provider_id: providerId } },
      ],
    },
  ],
});

/** Invoices attributed to nobody: no visit, no treatment plan, no appointment (*Not linked to a provider*). */
export const notLinked: Prisma.InvoiceWhereInput = {
  OR: [
    { financial_provider_source: 'explicit_unattributed' },
    { financial_provider_source: null, encounter_id: null, treatment_plan_id: null, appointment_id: null },
  ],
};
