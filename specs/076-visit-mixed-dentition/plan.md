# Implementation plan

Build the visit display from the recorded teeth and the existing tooth position catalogue. A position without a record receives a display-only marker. Both renderers use the marker for its label and interaction state. The original records remain the input to actions, selection filters, and API calls.

## Constitution check

The approved behavior is in MVP §10. The change uses the existing chart components, permission checks and tenant-scoped reads. It adds no API, storage, permission, or dependency. The label is available in English and Arabic, and tests cover both styles.
