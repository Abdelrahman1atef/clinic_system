# Both dentitions in visits

As a clinician, I want to see permanent and deciduous tooth positions as soon as I open a visit, including when the patient's current chart records one dentition.

بصفتي ممارسًا صحيًا، أريد ظهور مواضع الأسنان الدائمة واللبنية عند فتح الزيارة، حتى إذا كان مخطط المريض يسجّل مجموعة واحدة فقط.

- FR-001 (MVP v1.77 §10 rule 7, phase 24.3) Both visit chart styles show both dentitions by default without applying a preset.
- FR-002 The chart shows existing records with their documented status and actions. An unrecorded position has a bilingual label and cannot be selected or saved as a tooth.
- SC-001 Automated tests open an adult chart in Basic and a child chart in Advanced and verify that each displays the other dentition without a write.
