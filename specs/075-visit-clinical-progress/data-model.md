# Data model

- A visit finding uses its existing catalog or clinical identity and tooth number array.
- `procedures.execution_progress` is a `ProcedureExecutionProgress` enum with `completed`, `partial` and `not_started`. The additive database default is `completed` for new and historical services. Cancelled services display their cancellation status.
- The existing visit billing response relates services to invoices and includes scoped collector records with employee numbers.
