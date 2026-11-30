# Egypt medical rest recommendation

The first release gives a treating clinician in an Egyptian clinic a way to record recommended rest from an encounter and give the patient a bilingual PDF. The owner approved this scope. Official sick leave remains subject to MVP §29 VD4 and VD8. Assess each additional country separately.

## What the sources establish

| Source | Finding and effect on the feature |
|---|---|
| [Labor Law No. 14 of 2025, Article 131, Official Gazette](https://eta.gov.eg/sites/default/files/2026-03/law.no_.14.of_.2025.pdf) | The competent medical authority determines statutory sick leave. The law refers wage compensation to social insurance rules. The clinic PDF should make no decision about statutory leave or pay. |
| [Social Insurance and Pensions Law No. 148 of 2019, Articles 76, 80 and 82, National Organization for Social Insurance](https://www.nosi.gov.eg/ar/Lists/NOSILibrary/2-12-2019%20%D9%83%D8%AA%D8%A7%D8%A8%20%D8%A7%D9%84%D9%82%D8%A7%D9%86%D9%88%D9%86%20%D8%A7%D9%84%D8%AC%D8%AF%D9%8A%D8%AF.pdf) | Article 80 discusses treatment facilities designated by the health insurance authority and special agreements for certain providers. Article 82 makes the treatment facility’s leave duration decision binding on the employer under the law. These provisions do not establish that an ordinary private clinic licence confers that status. Article 76’s compensation limits are not limits on the clinician’s recommendation. |
| [Medical Liability and Patient Safety Law No. 13 of 2025, Articles 5–6](https://mksegypt.org/public/ar/laws/24660) | The law requires documentation of medical actions and restricts providers to their licensed scope. Link the recommendation to the original encounter and identify the treating clinician. |
| [Egyptian Health Council, dental ethics charter, Article 2](https://www.ehc.gov.eg/ar/dental-code-of-ethics-chapters) | Dental treatment records are confidential. Design the PDF for handover to the patient and omit diagnosis, treatment details and national ID. |

The official sources reviewed did not establish a universal private clinic certificate form, electronic submission requirement, or automatic employer acceptance for this recommendation. The template, fields and signature box below are product choices. An official issuance feature would need evidence of the relevant clinic’s authority, the applicable workflow, and any prescribed form.

## Implementation order

1. **Define the document in MVP §29.** Add `medical_rest_recommendation` as a separate issued visit document for organisations with country `EG`. Use this wording in the dialog and on every PDF and reprint.

   > The treating clinician recommends rest for the period shown. This document does not grant statutory sick leave or determine entitlement to sick pay.

   > يوصي الطبيب المعالج بالراحة خلال الفترة الموضحة. هذه الوثيقة لا تمنح إجازة مرضية قانونية ولا تحدد استحقاق الأجر عنها.

2. **Store and enforce issuance.** Extend `VisitDocument` with the new kind and two calendar dates. Keep the existing report data, add a distinct number prefix and yearly sequence, and enforce valid ordered dates and kind-specific fields in the migration. Use the existing visit document write grant, tenant and branch checks and visit issue window. Require the assigned treating provider with a recorded licence number. Resolve the country from the server’s organisation record. Reject invalid days, an end date before the start date, or a start date before the encounter date. Allow the same date for both fields. The clinician chooses the dates.

3. **Add the encounter action.** Put **Sick leave / اجازة مرضي** under the prominent **Documents** button so it can be reached from any encounter panel, including History. Title the dialog and PDF **Medical rest recommendation / توصية بالراحة الطبية**. Use server supplied eligibility. Offer a date range, the fixed wording and an Issue button. Reuse the cancellation and correction workflow with a reason. Corrections prefill dates and link to the cancelled document of the same kind. Keep existing recommendations readable under their original document scopes.

4. **Build the export.** Reuse the bilingual A4 report components and expose **Print** and **Download PDF**. Include patient name, clinic name and contact, encounter and issue dates, inclusive rest period, document number, clinician name and licence, and a place for the clinician to sign. Freeze the printed clinical and issuer details at issuance. Mark cancelled copies clearly on reprint. Use the existing audit infrastructure for issue, correction, cancellation and export. Offer the existing review notice PDF through a **Download PDF** action in its preview as well, using its current follow-up date rule.

5. **Verify before release.** Run automated checks for Egypt and non-Egypt tenants, direct API access, wrong branch, non-treating providers, missing licence, closed visits, invalid dates and same-day ranges. Cover correction links, cancelled reprints and audit events. Check Arabic and English text in the generated PDF, including the fixed wording and omission of clinical details. Apply the migration to an isolated database and confirm that existing medical reports still open and print.

6. **Release database, server, then client.** Apply both migrations in order. The first adds the enum value and the second uses it in the table constraint. Update all API instances before making the client action available. Once a recommendation is issued, an older API built with the previous enum cannot safely read the new records.
