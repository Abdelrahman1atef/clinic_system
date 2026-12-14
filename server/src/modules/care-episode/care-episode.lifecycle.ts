import type { Prisma } from '@prisma/client';

/** Invalidate decisions whose parent has left the state in which they were offered. */
export const invalidatePendingForAppointment = async (tx: Prisma.TransactionClient, appointmentId: string) => {
  await tx.$executeRaw`
    UPDATE care_episode_transfer_offers
    SET status = 'invalidated', responded_at = CURRENT_TIMESTAMP
    WHERE status = 'pending' AND episode_id = (
      SELECT id FROM care_episodes WHERE appointment_id = ${appointmentId}::uuid
    )`;
  await tx.$executeRaw`
    UPDATE care_financial_requests SET status = 'invalidated', updated_at = CURRENT_TIMESTAMP
    WHERE status = 'pending' AND EXISTS (
      SELECT 1 FROM care_episodes ce WHERE ce.appointment_id = ${appointmentId}::uuid
        AND ce.id IN (care_financial_requests.episode_id, care_financial_requests.target_episode_id)
    )`;
  await tx.$executeRaw`
    UPDATE procedure_return_requests SET status = 'invalidated', updated_at = CURRENT_TIMESTAMP
    WHERE status = 'requested' AND expected_episode_revision IS NOT NULL AND procedure_id IN (
      SELECT p.id FROM procedures p JOIN care_episodes ce ON ce.encounter_id = p.encounter_id WHERE ce.appointment_id = ${appointmentId}::uuid
    )`;
  await tx.$executeRaw`
    UPDATE invoice_discount_requests SET status = 'invalidated'
    WHERE status = 'requested' AND expected_episode_revision IS NOT NULL AND invoice_id IN (
      SELECT i.id FROM invoices i WHERE i.appointment_id = ${appointmentId}::uuid OR i.encounter_id IN (
        SELECT encounter_id FROM care_episodes WHERE appointment_id = ${appointmentId}::uuid AND encounter_id IS NOT NULL
      )
    )`;
};

export const invalidatePendingForEncounter = async (tx: Prisma.TransactionClient, encounterId: string) => {
  await tx.$executeRaw`
    UPDATE care_episode_transfer_offers
    SET status = 'invalidated', responded_at = CURRENT_TIMESTAMP
    WHERE status = 'pending' AND episode_id = (
      SELECT id FROM care_episodes WHERE encounter_id = ${encounterId}::uuid
    )`;
  await tx.$executeRaw`
    UPDATE care_financial_requests SET status = 'invalidated', updated_at = CURRENT_TIMESTAMP
    WHERE status = 'pending' AND EXISTS (
      SELECT 1 FROM care_episodes ce WHERE ce.encounter_id = ${encounterId}::uuid
        AND ce.id IN (care_financial_requests.episode_id, care_financial_requests.target_episode_id)
    )`;
  await tx.$executeRaw`
    UPDATE procedure_return_requests SET status = 'invalidated', updated_at = CURRENT_TIMESTAMP
    WHERE status = 'requested' AND expected_episode_revision IS NOT NULL AND procedure_id IN (
      SELECT id FROM procedures WHERE encounter_id = ${encounterId}::uuid
    )`;
  await tx.$executeRaw`
    UPDATE invoice_discount_requests SET status = 'invalidated'
    WHERE status = 'requested' AND expected_episode_revision IS NOT NULL AND invoice_id IN (
      SELECT id FROM invoices WHERE encounter_id = ${encounterId}::uuid OR appointment_id IN (
        SELECT appointment_id FROM care_episodes WHERE encounter_id = ${encounterId}::uuid AND appointment_id IS NOT NULL
      )
    )`;
};
