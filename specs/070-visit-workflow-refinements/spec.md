# Feature 070 — Visit workflow refinements

Owner approval to begin: 2026-11-24. Implements MVP §§6–10, 12, 15, 20, 28–29 and phases.md 19.1–19.6.

1. Reception sees ticket, authorized actions, file number, patient, visit date/time, provider, visit category, historical coverage, opening actor and collector in that order. Calls and close use the current workflows.
2. The clinician reaches a focused complaint, signs/symptoms and diagnosis editor. Suggestions are shown only for the active field. The patient visit history starts with a permission-scoped account statement, followed by visit date, provider, historical coverage, complaint, diagnosis and notes.
3. Tooth-based services accept several teeth. The server prevents duplicate active service/tooth pairs in a visit, including concurrent writes. Removal of an erroneous unbilled service reverses related work and leaves an audit trail. Issued items use the settlement workflow.
4. The invoice list shows the filtered invoice count, visit date, patient, provider, issuance date, latest collection timestamp and collector, financial amounts and status. Detail shows each payment and allows printing its 80 mm ticket. An issued balance prompts authorized clinicians and reception staff, including after partial collection.
5. Review notice and medical report open, print and save from the visit and patient history according to existing rules. The provider can manage reusable stamp and signature assets. Issued reports and prescriptions reprint with the assets selected at issue. The current sick-leave gate (VD4/VD8) applies.
6. New staff chat notifications in the focused clinic tab show a clickable in-app alert and play a quiet, independently mutable sound after interaction. Initial load establishes a baseline. The notification bell retains its inbox and recipient scope. The sidebar shows the total unread message count and updates after a conversation is read.

Acceptance: exercise the reception-to-clinician handoff and multiple-payments flow, clinical history, consecutive/concurrent service edits, immutable document reprinting, and chat arrival outside the chat page with sound on/off. Verify both languages and narrow/wide layout.
