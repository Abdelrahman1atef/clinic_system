# Plan

1. Add regression tests at the real document API interceptor, the encounter history, queue and billing entry points.
2. Reuse scoped billing reads and report builders, and use existing activity notifications for refresh.
3. Render representative compact prescriptions and test the statement against synthetic cancellation and credit scenarios.
4. Record results of the required client and server gates before integration.

## Constitution check

The change keeps existing tenant, branch and permission checks. It preserves invoice, tax and credit rules and document audit events. It has no migration or runtime dependency. The legal gate for sick leave remains in force.
