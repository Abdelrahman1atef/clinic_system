# WP-16 work sequence

Catalog, warehouses and lot management: T099, T100, T101, T102, T103 and T137. One accountable lead per child, assigned before Ready.

This file is the child breakdown only. The master plan already says what the package is and why - §26 for the gaps, §28 for the tasks and their direct prerequisites, §32 for the acceptance suites - so nothing here restates it or decides it again. Estimates are engineering days and are not assigned yet; they are set with the lead, before the child goes Ready.

T099 comes first and is the only child in this package whose prerequisite is already met: T122 landed on master as `8c0ac0a79`. Everything after it is chained, and the chain is the master's.

## T099 — extend the universal item catalog, units and barcodes

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Required artifact |
|---|---|---|---|---|---|---|
| WP-16-T099-01 | T099 | T122; existing `AccountingStockItem`, `ClinicalCatalogItem` and `DrugCatalogItem` | One item identity across the catalogue, with bilingual categories, and nothing that already names an item is duplicated | G57 FR-058 | INV-10 | The universal item record and its category model: bilingual category names, the mapping from the three existing item tables, and the migration that keeps every existing row addressable |
| WP-16-T099-02 | T099 | T099-01 | Every item can carry barcodes, and a barcode resolves to exactly one item | G57 FR-058/FR-059 | INV-10 | Barcode storage and resolution: uniqueness per item and per organisation, the refusal when a barcode already belongs to another item, and the lookup path the scanner uses |
| WP-16-T099-03 | T099 | T099-01 | Units convert exactly, and an unsupported conversion is refused rather than rounded | G57 G71 FR-059 | INV-10 | Unit and conversion model with exact representation (no float arithmetic in the conversion path), the refusal for an unsupported or lossy conversion, and the tests that pin the precision boundary - independent of T123, which owns rejected pre-bill goods |

## T100 — implement warehouses and storage locations

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Required artifact |
|---|---|---|---|---|---|---|
| WP-16-T100-01 | T100 | T099, T080 | A branch holds warehouses, a warehouse holds storage locations, and stock says where it is | G58 FR-060 | INV-01 | Warehouse and storage-location model with its migration, the branch scoping, and the default location every existing balance is assigned to |
| WP-16-T100-02 | T100 | T100-01 | A location's stock is a view of the branch balance, never a second balance that can drift | G58 FR-061 | INV-01 | The allocation model and the reconciliation query that proves location totals equal the branch balances it belongs to |

## T101 — implement physical allocations and reconciliation

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Required artifact |
|---|---|---|---|---|---|---|
| WP-16-T101-01 | T101 | T100 | A receipt, movement or issue names the location it touched, and the location detail reconciles to the branch balance that stays authoritative | G58 FR-061 | INV-01, INV-05 | Allocation writes on the existing stock paths; the branch balance remains the stock quantity and the valuation (master §14.2) and the location rows carry the detail beneath it |
| WP-16-T101-02 | T101 | T101-01 | A drift between locations and the branch balance is detected and reported, not silently corrected | G58 FR-061 | INV-01 | The reconciliation report and its refusal: a difference is a blocker with the rows named, not an adjusting entry |

## T102 — implement receiving inspection and quarantine

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Required artifact |
|---|---|---|---|---|---|---|
| WP-16-T102-01 | T102 | T101 | A receipt can be received partially and lands in inspection before it is available | G59 FR-063 | INV-02 | The receipt state path: partial receipt, inspection hold, and the quantities that move at each step |
| WP-16-T102-02 | T102 | T102-01 | Quarantined stock cannot be consumed, counted as available, or valued as if it were | G59 FR-063 | INV-03 | The quarantine refusal on every consumption path, and the valuation treatment that keeps held stock out of available quantity |

## T103 — implement FEFO and expiration eligibility

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Required artifact |
|---|---|---|---|---|---|---|
| WP-16-T103-01 | T103 | T102 | An item carries lots with expiry, and an expired lot is not eligible | G59 FR-062/FR-064 | INV-04 | Lot and expiry model, eligibility rule, and the refusal on an expired or unrecorded lot where the item requires one |
| WP-16-T103-02 | T103 | T103-01 | FEFO picks physical stock and financial FIFO picks layers, and the two stay independently correct | G59 FR-064 | INV-04, INV-05 | The FEFO selection path beside the existing FIFO layering, with the tests that show one does not bend the other |

## T137 — qualify storage controls, holds, recall tracing and disposition

| Child | Parent | Needs | Outcome | Gap to requirements | Checks | Required artifact |
|---|---|---|---|---|---|---|
| WP-16-T137-01 | T137 | T103 | A recall can trace a lot through transferred, held and consumed quantities to its final disposition, and each of master §14.7's four cases is shown | G59 FR-062/FR-063/FR-064/FR-096 | INV-11 | The recall drill over §14.7's four cases: a split lot, a storage excursion, an already consumed lot, and an attempted cross-tenant lookup - each with the quantities it reconciles, the alerts it raises and the access record it leaves |

**Order.** T099-01 first, because every later child names an item through it. T099-02 and T099-03 follow it and do not touch each other. T100-01 opens the location work and T100-02 closes it; T101 follows T100, since an allocation needs somewhere to allocate to. T102 and T103 are sequential by the master's prerequisites: inspection before eligibility. T137 closes the package.

**Parallelism.** T099-02 and T099-03 touch different tables and can run at the same time. T100-02 and T101-01 both read the location model and must not be written by two leads. T102 and T103 both move stock states, so one lead owns the state machine across both.

**What is deliberately not here.** T122 and T098 (WP-15) are its prerequisites and are on master. T104-T106 counts and alerts (WP-17), T112 procurement (WP-18), T123 exact-quantity qualification of rejected goods, and T115 equipment are other packages' tasks; this one produces the catalog and the location model they consume and does not implement them.
