# WP-23 · Contract ownership

Name exactly one producing WP per contract or schema element in the central coordination records. The owner of the defining master task supplies its versioned definition. Consumers link the producer and record compatibility evidence. Resolve collisions before modifying shared interfaces.

| Contract boundary | Producer | Consumers and required handoff |
|---|---|---|
| Deployment capabilities, worker inventory and lifecycle classification | WP-02 | All affected packages cite master §§6, 22–23 and T118 |
| Installation identity and replacement | WP-04 | WP-06 installation and WP-08 policy binding |
| Local recovery manifest and backup keys | WP-05 | WP-06 updates and WP-11 encrypted transfer |
| Installer, release signing and supported versions | WP-06 | WP-10 release catalog and WP-27 candidate |
| Catalog, rights, pricing and fulfillment | WP-07 | WP-08, WP-09, WP-24 and WP-25 consume one commercial authority |
| Offline policy and acknowledgments | WP-08 | WP-09 administration and WP-25 activation status |
| Native notification delivery and recovery | WP-14 | WP-06 and WP-27 retain the independent bridge |
| Shared stock boundary and cutover | WP-15 | WP-16 through WP-19 preserve Feature 078 financial invariants |
| Customer checkout and service lifecycle | WP-24 for checkout, WP-25 for post-sale operations | Distinct interfaces share WP-07 fulfillment |

For other interfaces derive the producer from §28 and record it before Ready. Preserve one worker authority per job. WP-02 coordinates the registry while each domain producer owns its actual job contract.

Each contract records version, input/output, ownership, permission and scope, validation, errors, idempotency, compatibility, migration needs, audit, consumer list and test fixtures. Require affected consumer review before incompatible edits. Use additive changes and an explicit transition window. Material architectural or commercial changes require owner review.

For shared UI changes register one producer for the affected component in packages/ui. Reuse tokens, components and translations. Check Arabic, English, RTL, accessibility, keyboard behavior and affected clinic, admin and landing consumers with approved automated tests.
