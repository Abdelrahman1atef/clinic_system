# Contracts — 058 (all under /api/v1, envelope through utils/response.ts)

| Route | Permission | Body → result |
|---|---|---|
| GET /treatment-plans/:id/additional-costs | additional_costs:read | list with the names of requester, consent recorder and decider |
| POST /treatment-plans/:id/additional-costs | additional_costs:request | { kind, service_id?, tooth_number?, description?, clinical_reason, proposed_amount, encounter_id? } → 201; plan accepted / in_progress only (409 `additional_cost.plan_not_open`) |
| GET /additional-costs?status= | approve or record_consent | the queue, branch-scoped |
| POST /additional-costs/:id/consent | additional_costs:record_consent | { outcome, given_by, giver_name?, method, document_id? } → agreed: pending_financial_approval; declined: rejected |
| POST /additional-costs/:id/decision | additional_costs:approve | { decision, note } → approved runs the effect in the same transaction |
| POST /additional-costs/:id/withdraw | additional_costs:request (requester) or Owner | → withdrawn |

Errors: 400 validation, 403, 404 (another organisation or branch), 409 `additional_cost.stale_state` / `plan_not_open`.
