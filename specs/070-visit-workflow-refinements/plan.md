# Implementation plan

Use the existing React UI kit, Express modules and Prisma repositories. Follow MVP v1.68 and the scenarios in spec.md.

## Constitution check

Use the existing branch-aware permissions and organization scoping. Review any schema addition for tenant isolation and migration safety. Preserve money/receipt attribution and issued document snapshots. Keep all new strings bilingual. Verify concurrency at the service boundary and write tests before changes. Run the affected workspace gates and record results in quickstart.md.

## Delivery sequence

1. Trace the visit list, patient history and invoice joins to identify the available opening actor, coverage and payment data. Use explicit unknown values for legacy records. Confirm mobile layout and deep links.
2. Add service rules using existing transaction, billing and chart paths. Test issued/draft cases and concurrent service creation.
3. Build invoice summaries, balances and ticket entry point using existing payment and statement contracts. Use clinic time.
4. Reproduce the reported documents issue. Secure provider assets through an authorized private upload path and preserve issued snapshots.
5. Add chat feedback using the existing notification poll and account preferences. Test the baseline, repeated polls, background tabs and mute.
