# Design decisions

Use an explicit marker on the existing native detail control. Existing links retain modifier behavior and remain keyboard stops. A normal click elsewhere in the row invokes that action. Candidate inference from the first link was rejected because some rows link to parent records, print files, or expose several actions.

Update the canonical interaction rule after the open amendment in feature 070 is resolved. The shared primitive can be prepared without activating it in any screen.

## Initial screen map

| Screen | Existing detail action |
|---|---|
| Patients list | Patient file link |
| Clinic visits and patient visit tab | Encounter details with the existing return context |
| Appointment list and patient appointment tab | Existing appointment dialog |
| Treatment plans | Plan details with return to the list |
| Patient documents | Existing document viewer |
| Clinic invoices and patient billing | Invoice details |
| Waiting room | Existing pre-visit panel, using the same read permissions as the patient-name action |
| Console tenants, leads, subscriptions and invoices | Existing detail links for each record |
| Reports, totals and export previews | Static where a row has no record destination |

On payment rows with multiple links, the existing Open invoice action is the candidate for the row destination. The patient's name remains a separate link. Finish the inventory and confirm row-specific destinations before enabling each screen.
