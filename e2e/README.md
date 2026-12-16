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
  - **Give it an identity unique to the attempt.** The patients are named and numbered per attempt. A delete exists
    (`DELETE /patients/:id` soft-deletes behind `patients.delete`), but the appointment is what cannot be un-checked,
    and both journeys need a record they can act on.

  The room and the working-hours checks still decide from an absence, with a positive render signal in front of it;
  that is the compromise the page allows, and it is not the same as reading an absence as "already done". A control
  that has not rendered yet and a control that is finished look identical, and that confusion has cost more runs in
  this suite than any product defect.
- A failure on attempt 1 and a different failure on attempt 2 is not necessarily two bugs. Check whether the
  second one is the first one's leftovers.

## The stack's host port is chosen per run

`global-setup.ts` publishes the `web` container on a host port the OS hands out, not on 80/443/8443 (#40): a shared
runner that already holds one of those used to take the whole job down at `up`, with no test executed. `e2e/env.ts`
reserves the port before the stack starts — the app's own addresses and the verification e-mail's link are built into
the containers at `up` time — and `global-setup.ts` reads the mapping back with `docker compose port web 80`, failing
loudly if the two disagree.

A fixed port cannot collide any more, because nothing is fixed. The port is ephemeral, and the socket is released before
docker binds it, so another process can take it in that window or two concurrent runs can be handed the same one: a
collision at `up` re-reserves and retries **once**, and a second one fails the run rather than being retried away.

Two consequences worth knowing:

- **`E2E_WEB_PORT`** pins it (`E2E_WEB_PORT=80 npx playwright test` gives the suite the addresses it had before this
  change). What it does not restore is the ports a person can reach by hand: the overlay publishes web's `:80` and nothing
  else, so 443 and 8443 stay closed even when the host port is 80. Without the variable the address is
  `http://localhost:<port>`, so a URL copied from a job log carries the port.
- **`E2E_REUSE_STACK=true`** takes the port from the `deploy/.env` the running stack was created with, and falls back to
  80 for a stack built before this change. A reused stack is only reachable on its own port; reserving a fresh one would
  point the suite at nothing.

## Proving a retry fix

A green run never takes the retry branch, so it cannot show that the re-entrant paths work. `critical-path.spec.ts`
carries `E2E_FORCE_ATTEMPT_FAILURE`: with it set to `1`, the first attempt throws at the very end — after every
record exists — and the retry runs the story against that state. Never set it in a gate run; it makes the job
depend on a retry to go green.

Do not reach for `E2E_REUSE_STACK` as the cheap version of this. It re-runs the suite in a *fresh* run, where
`test.info().retry` is 0, so it computes attempt 0's names again and collides exactly as the first run did. A green
reuse run would prove the opposite of what it looks like.

The real fix is per-attempt isolation — a fresh database and a fresh bootstrap for every attempt — and it
is a harness change, not a line in a spec. It is not done, and this note exists so the next person writing a
step knows the rule the suite is currently living by rather than discovering it from a red run.
