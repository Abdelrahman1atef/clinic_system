# WP-08 | Acceptance for T033, the proof of possession the registration relies on

**Status: a stub, and deliberately no more than one - WP-08's own `spec.md`, `plan.md` and `tasks.md` replace it when they are written.** It holds one guarantee and no other: the **proof of possession** - a statement signed by an installation's key, verified against the public key the registration stores, with no network. WP-08 has no package documents on master - no `spec.md`, `plan.md` or `tasks.md` - so T033's guarantee had nowhere to live when WP-04's acceptance stopped claiming it. This file is the minimum home for that one guarantee, not a specification of T033. The package's own documents, when they are written, replace and extend it.

What made this necessary: WP-04's acceptance promised that a registration with a proof that does not verify is refused. The code never took a proof - `platform-installation.service.ts` says so in as many words - and the spec hands verification to T033 (§4). So the guarantee was real, and it had fallen between two work packages: it would have shipped as a promise nobody kept, recorded in the acceptance of the package that does not implement it.

## T033 · Implement signed offline entitlement verification

Master trace: `T033`, owner WP-08, prerequisites T031, T070, T133, gate G12, suite COMM-08 (`master-plan-r3.md:2475`, `progress-register.md:369`).

**The guarantee this file holds, so it is not lost again:**

1. **A statement signed by an installation's key verifies against the public key that installation registered**, and against no other. The public key is the one WP-04's T031-02 stores and T031-03 registers; T033 is where the signature over it is checked on a path that matters (a licence refresh, a transfer, a support action that claims to be about this installation).
2. **A statement signed for installation A does not verify on installation B**, and the refusal is a stable code the caller branches on rather than a message string.
3. **The verification works with no network reachable.** G12's offline half is the reason the identity exists; a check that needs the platform is not the check the plan asked for.
4. **The proof of possession is required wherever the platform acts on a claim about an installation** - including the paths T031-03 opened. A registration records; anything that *acts* on the registration verifies. Where that line falls for each route is T033's own specification to draw.

**What this stub does not claim:** no case is written, nothing is implemented, and T033 has no code on master. The four points above are the criterion WP-08's specification has to meet, recorded here because WP-04's acceptance is no longer the place that can hold them.
