/**
 * 034 (MVP v1.30 §25 part 4): the modules whose daily steps and export runner join the lifecycle run (each registers
 * itself on import). Imported by `server.ts` and the lifecycle CLI — never by the queue, which the modules use.
 */
import '../tenant-export/tenant-export.service';
import '../tenant-deletion/tenant-deletion.service';
import '../data-request/data-request.service';
import '../tenant-domain/tenant-domain.service';
import '../additional-cost/additional-cost.expiry';
