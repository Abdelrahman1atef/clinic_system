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

- A step that creates something must be safe to run a second time. There are three ways, and a step should use the one
  that fits what the API allows:
  - **Ask first.** The Doctor and the Receptionist in `critical-path.spec.ts` are checked against the user list before
    they are created, and the room and the working hours are checked the same way. This needs a positive signal that
    the list has rendered: a count taken before it does reads zero and creates the duplicate the check was meant to
    prevent.
  - **Replace it.** The waiting-hall screen is removed and recreated, because its link is returned once and can never
    be recovered for a screen a retry inherits.
  - **Give it an identity unique to the attempt.** The patients are named and numbered per attempt, because there is
    no delete for a patient and no way to un-check an appointment, and both journeys need a record they can act on.

  None of these is reading an absence as "already done". A control that has not rendered yet and a control that is
  finished look identical, and that confusion has cost more runs in this suite than any product defect.
- A failure on attempt 1 and a different failure on attempt 2 is not necessarily two bugs. Check whether the
  second one is the first one's leftovers.

The real fix is per-attempt isolation — a fresh database and a fresh bootstrap for every attempt — and it
is a harness change, not a line in a spec. It is not done, and this note exists so the next person writing a
step knows the rule the suite is currently living by rather than discovering it from a red run.
