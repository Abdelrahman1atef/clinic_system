# Research — 058

- **Bell type**: reuse `NotificationType.alert` with translation keys, no enum migration. Rejected: a new `approval` type.
- **Expiry job**: a registered lifecycle step (per organisation, resumable, tested) rather than the per-minute communication tick.
- **Approved per-session cost**: a planned procedure in the plan's last open phase, or a new phase *Additional* when none is open — items
  live in phases (011). Rejected: a plan-level cost line (breaks `planInvoices`).
- **Fixed plan by phase**: the extra amount goes to the last phase's amount so `phase_amounts` still adds up (057 check).
- **Emergency procedure vs the approval's planned item**: link them on approval so the visit never bills the work twice.
- **Role editor guard**: validated in `role.service`; the §20 matrix test pins the defaults.
