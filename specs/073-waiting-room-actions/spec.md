# Waiting room actions

Owner approval received 2026-11-25. Implements MVP v1.71 §8 rules 26–27 and 32, and Phase 22.

## User stories

- As a doctor, I see open arrivals first and can call a patient again after starting the visit.
- As a receptionist, I can open the closed visits and print an authorized collection receipt from the waiting row.
- بصفتي طبيبًا، أرى الزيارات المفتوحة أولًا ويمكنني إعادة استدعاء المريض بعد بدء الزيارة.
- بصفتي موظف استقبال، أستطيع عرض الزيارات المغلقة وطباعة إيصال تحصيل مصرح به من صف الزيارة.

## Requirements and acceptance

- Both layouts share Waiting, Closed visits and All. Waiting is selected on entry and contains arrivals awaiting payment, checked-in and in-progress. Counts match the arrivals. Table shows visit date/time and doctor, with the opener and arrival-date columns removed.
- The six requested actions appear directly when permitted. Recall increments the existing count without changing clinical state. Other-day and unauthorized calls fail.
- Receipt printing opens directly for one available collection and offers a picker for more. The existing scoped payment ticket is the source of each reprint.
