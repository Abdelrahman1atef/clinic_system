# Implementation plan — Feature 071

Use the shared React table kit and existing React Router links or dialog buttons in client and admin. Preserve the native keyboard destination in each record. A pointer action on the row delegates to an explicitly marked control.

## Constitution check

The canonical MVP interaction amendment is a rollout dependency. Feature 070 already changes the canonical specification and overlapping screens. The owner directed the rollout to continue in 071. Keep 070 changes when resolving overlap during integration. Keep all existing API contracts and role scopes. No new data or translation keys are necessary for the shared pattern.

## Work sequence

Implement and test the opt-in kit behavior first. Inventory applicable destinations across clinic and operator tables and lists. Bind each row after the canonical amendment. Verify both directions, mobile, native links and independent controls. Run affected workspace gates and planner review before merge.
