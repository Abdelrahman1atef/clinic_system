# Automated verification

From `client/`, run `npx vitest run src/test/components/dental/DentalChartSection.test.tsx src/test/components/dental/useChartTouch.test.ts src/test/help/content.test.ts --maxWorkers=1`. The two new visit cases initially failed because the opposite dentition had no rendered position. After the change, all 58 tests passed.

`npm run typecheck`, `npm run lint`, and `npm run build:check` passed. Lint reported existing warnings. The initial download was 246.1 KB against a 267 KB budget.

Full client gate at the owner's merge request: shard 1 passed 896 tests with one existing skip, and shard 2 passed 1,023 tests. Shards 3 and 4 were still in the sequential run.
