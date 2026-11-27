# Implementation plan

Use the existing React encounter and Express encounter modules. The clinical panel uses the existing findings, intake, allergy and notes paths. The service table reads the existing invoice and scoped collector data. Persist execution progress on the procedure for display and return review. The existing lifecycle drives chart and treatment plan updates.

## Constitution check

MVP v1.73 and roadmap 24.1–24.2 define the scope. Reuse kit controls, bilingual keys, tenant-scoped repositories, existing permission guards and audit logging. Verify with automated component, route and persistence tests. A schema change requires an additive versioned migration.

See [research](research.md), [data model](data-model.md), [contracts](contracts/visit.md) and [verification](quickstart.md).
