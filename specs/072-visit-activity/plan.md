# Implementation plan

Reuse the waiting table and cards, current grants, branch membership, notification storage and the bell poll. Emit patient
activity after committed operational writes. Keep patient names within appointment access and omit amounts and methods.
Use EN/AR translations. No migration, new endpoint or permission, client session storage, or billing calculation change.
Check shared waiting views, notifications, retries, recipient exclusions and both workspace gates.
