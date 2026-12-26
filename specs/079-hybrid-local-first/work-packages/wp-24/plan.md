# WP-24 | Implementation plan

Companion to `spec.md`. Written at `88198b99`. This plan says how the work is shaped, what the smallest change per requirement is, which paths it touches and what it risks. It authorizes nothing.

## 1. Shape of the work

Four master tasks in three stages. T138 is a property of the sign-up path rather than a new surface, so it comes first and its third child is the case that states the property. T139 configures what provisioning already does. T140 and T141 are the store and its two sales paths, and both wait on WP-07 rather than on anything here.

| Stage | Tasks | What it settles | Can it be reviewed alone |
|---|---|---|---|
| 1 | T138-01, T138-02, T138-03 | A pending sign-up survives its link, carries its intent across a sign-in, and cannot become two clinics | Yes, this slice |
| 2 | T139-01 | The form offers only what the server accepts | Yes, after stage 1 |
| 3 | T140-01, T141-01 | The store, and both sales paths through one fulfilment | Only after WP-07's T069 |

## 2. Smallest change per requirement

| Requirement | Smallest change | Why not less |
|---|---|---|
| FR-034, G73: resume an interrupted sign-up | Stop deleting the pending row at the link's expiry, and give the expired case its own answer | Keeping the row without a distinct answer leaves the person reading "invalid link" with nothing to do |
| FR-034: an e-mail that already has an account | Keep the pending row and name the sign-in route, then offer the clinic after sign-in | Deleting the row (today) is what makes the path a dead end |
| G73: no duplicate clinic | One provisioning path, consumed by one e-mail, and three cases that assert the counts | The property holds today for three accidental reasons; without the cases it holds until someone adds a fourth path |
| FR-084, G73: safe starter configuration | The form reads the same eligibility source the write checks | A second copy of the rule in the form is the defect, not the fix |
| FR-022, FR-085, G74: the store | A read over WP-07's catalog, with a quote preview and no write path to entitlements | A store that can grant is a second source of truth |
| FR-086: two sales paths | Both call T069's fulfilment; the assisted path adds the seller, the acceptance and the proof | Two fulfilment paths is how a duplicate right gets minted |

## 3. Affected paths

| Area | Paths | Change |
|---|---|---|
| Sign-up | `server/src/modules/signup/signup.service.ts`, `signup.repository.ts`, `signup.routes.ts` | The expired state, the retained row, the intent carried across sign-in |
| The daily job | the `trials-tick` job and `cleanupExpired` | Stop deleting at expiry; delete on the retention clock instead (§9 decision 1) |
| Provisioning | `server/src/modules/platform-tenant/platform-tenant.service.ts` | No change; T138-02 calls the same function |
| Onboarding | `server/src/modules/onboarding/onboarding.service.ts` | No change: the checklist is computed, so it resumes; T139 adds the eligibility read the form needs |
| The form | `client/src/pages/` sign-up and the portal | The options, the expired state, the resume prompt |
| Messages | `server/src/config/locales/{en,ar}/translation.json` | The new states, both languages |
| Docs and API | `docs/api/openapi.json` | The changed sign-up responses, regenerated through `OPERATION_NOTES` / `QUERY_NOTES` rather than hand-edited |

## 4. Migration and data

- **No schema change is required by T138.** The pending row already carries everything the resume needs; what changes is when it is deleted.
- **The retention clock (§9 decision 1) may need one column or none**, depending on the answer: a `keep_until` beside `expires_at`, or a rule in the job. It is the only place in this package where a schema change is plausible.
- **Nothing is migrated.** No existing clinic's data is touched by any child of this package.

## 5. Risks

| Risk | Why it bites | Mitigation |
|---|---|---|
| Retaining pending sign-ups retains personal data | A name, a phone and a hashed password for someone who is not yet a customer | The retention clock is the owner's decision, not a default; §9 decision 1 |
| A resume that provisions twice | Two paths to `provisionTenant` is how a duplicate clinic appears | One provisioning path, consumed by one e-mail, plus T138-03's three cases |
| A form that disagrees with the server | The customer learns the rule after submitting | The form reads the source the write checks, and the case asserts no submission reaches a predictable refusal |
| A store that mints a right | Two sources of truth for entitlements | The store has no write path to entitlements; the case is a failed write with no right behind it |
| The inherited T020 blocker | T139's deployment question and T141's unattended purchase are hosted behaviours | Named in `spec.md` §9 and in `acceptance.md` §12; the audit does not depend on it |

## 6. Rollout

Nothing ships from this slice. T138's changes are behind the sign-up flag that already exists (`SIGNUP_ENABLED`), so a deployment can turn the whole path off without a revert. T139's form ships with the same flag. T140 and T141 ship only with WP-07's fulfilment.

## 7. Estimates

| Local | Task | Estimate |
|---|---|---|
| WP-24-T138-01 | A pending sign-up outlives its link | 2-3 days |
| WP-24-T138-02 | `sign_in_instead` carries the intent | 3-4 days |
| WP-24-T138-03 | One clinic per e-mail, as a property | 2 days |
| WP-24-T139-01 | The form offers only what the server accepts | 3-4 days |
| WP-24-T140-01 | The store | 5-6 days |
| WP-24-T141-01 | Two sales paths, one fulfilment | 4-5 days |

Engineering estimates under master §30, not commitments. They exclude the owner decisions in `spec.md` §9.
