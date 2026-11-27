# Design decisions

- Employee numbers already travel in the authorized visit billing response. Render that value from the existing read.
- Findings already store multiple tooth numbers. Extend the original finding and prevent duplicate tooth-based entries in the visit write transaction.
- Clinical progress needs its own representation because cancellation drives settlement and reversals. Retain historical completed displays and use existing invoice and return rules.
