# e2e

Playwright specs that drive the built images through `docker compose` (`playwright.config.ts`), run by the
`e2e` job in CI, which needs `build` and therefore only runs when the production images build.

## Known design issue: a retry inherits the previous attempt's database

The suite is not isolated per run. A failed attempt leaves its data behind — the branch, the room, the
working hours, the users, the patients — and Playwright's automatic retry (`retries` in
`playwright.config.ts`) re-runs the same spec against that same stack. Every write in a spec therefore has
to be re-entrant: check what is there, and take the path that already exists rather than writing it again.

This is not hypothetical. The first execution of `critical-path.spec.ts` in CI failed at step 11, and the
automatic retry failed earlier, at step 1, with:

```
alert: This range overlaps an existing range on the same day
```

because step 1 adds a 09:00-17:00 range for every day and the failed attempt had already added them. The
app was right to refuse; the spec was wrong to ask twice. Step 1 now checks for an existing range before
adding one.

Two consequences worth keeping in mind when writing a step:

- A step that creates something must first ask whether it is already there (`Room 1`, a service, a user, an
  appointment on a given slot). A step that assumes a clean database will pass locally and fail on the
  second CI attempt, which is the worst place to find out.
- A failure on attempt 1 and a different failure on attempt 2 is not necessarily two bugs. Check whether the
  second one is the first one's leftovers.

The real fix is per-attempt isolation — a fresh database and a fresh bootstrap for every attempt — and it
is a harness change, not a line in a spec. It is not done, and this note exists so the next person writing a
step knows the rule the suite is currently living by rather than discovering it from a red run.
