# Pilot notes

The clinic-facing part of each pilot release: what changes in what a clinic does, in Arabic and in English, and nothing about the schema or the code. Releases themselves are recorded in `docs/operations/release-rollback.md`; this file is the part of a release the clinic reads.

An entry takes its date from the release record. Until a release record names the release, the entry is marked pending.

## Batch tracking on a receipt

*Pending release.* The date comes from the release record when this release is cut.

**العربية**

لو العيادة ما اختارتش تشغيل أو إيقاف تتبّع الدفعات لصنف، أول استلام فيه رقم دفعة وتاريخ صلاحية مع بعض بيفعّل التتبّع من الاستلام ده، وبعدها الحقلين مطلوبين في كل استلام. الإيقاف الصريح بيفضل زي ما هو.

لو الصنف لسه مش بيتتبّع، واستلام فيه حقل واحد بس — رقم دفعة من غير صلاحية، أو صلاحية من غير رقم دفعة — السطر بيتحفظ زي ما اتكتب، والتتبّع مش بيتفعّل.

**English**

If a clinic has not chosen to turn batch tracking on or off for an item, the first receipt that carries both a batch number and an expiry turns tracking on from that receipt, and both fields are required on every receipt after it. An explicit off stays in effect.

If the item is not tracking yet and a receipt carries only one of the two fields, a batch number without an expiry or an expiry without a batch number, the line is kept as it was typed and tracking does not start from it.
