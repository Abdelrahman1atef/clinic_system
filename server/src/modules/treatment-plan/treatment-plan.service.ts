/**
 * Spec §11 Module 7 — business logic for treatment plans, phases and planned procedures. Endpoint
 * implementations land incrementally with each user story (T023 onward); this file exists now so the
 * module has its five mandated layers (constitution VI) before any route calls into it.
 */
export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}
