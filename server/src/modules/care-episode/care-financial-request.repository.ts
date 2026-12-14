import { createHash } from 'node:crypto';
import { CareFinancialRequestStatus, CareFinancialRequestType, Prisma } from '@prisma/client';
import prisma from '../../config/db';

export type FinancialTx = Prisma.TransactionClient;

export const findRequests = <T extends Prisma.CareFinancialRequestFindManyArgs>(args: T) => prisma.careFinancialRequest.findMany(args);
export const countRequests = (args: Prisma.CareFinancialRequestCountArgs) => prisma.careFinancialRequest.count(args);
export const findRequest = (args: Prisma.CareFinancialRequestFindFirstArgs) => prisma.careFinancialRequest.findFirst(args);
export const findRequestOrThrow = (args: Prisma.CareFinancialRequestFindFirstOrThrowArgs) => prisma.careFinancialRequest.findFirstOrThrow(args);

const stable = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => [key, stable(item)]));
};

export const payloadHash = (payload: unknown) =>
  createHash('sha256').update(JSON.stringify(stable(payload))).digest('hex');

export const create = (tx: FinancialTx, input: {
  organization_id: string;
  branch_id: string;
  episode_id: string;
  invoice_id: string | null;
  request_type: CareFinancialRequestType;
  payload: Prisma.InputJsonValue;
  requester_id: string;
  requester_grants: Prisma.InputJsonValue;
  expected_episode_revision: number;
  target_episode_id?: string | null;
  target_episode_revision?: number | null;
  idempotency_key: string;
  reason: string;
}) => tx.careFinancialRequest.create({ data: {
  ...input,
  payload_hash: payloadHash(input.payload),
  expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
} });

export const approveForExecution = async (tx: FinancialTx, organization_id: string, id: string, decided_by_id: string, decision_reason: string | null) => {
  const result = await tx.careFinancialRequest.updateMany({
    where: { id, organization_id, status: 'pending', expires_at: { gt: new Date() } },
    data: { status: 'approved_pending_execution', decided_by_id, decision_reason, decided_at: new Date() },
  });
  return result.count === 1;
};

export const authorizeTargetEpisode = async (tx: FinancialTx, organization_id: string, id: string, actor_id: string, grants: Prisma.InputJsonValue) => {
  const result = await tx.careFinancialRequest.updateMany({
    where: { id, organization_id, request_type: 'patient_credit_application', status: 'pending', expires_at: { gt: new Date() }, target_authorized_by_id: null },
    data: { target_authorized_by_id: actor_id, target_authorized_at: new Date(), target_authorizer_grants: grants },
  });
  return result.count === 1;
};

export const markExecuted = async (tx: FinancialTx, organization_id: string, id: string, reference: string) => {
  const result = await tx.careFinancialRequest.updateMany({
    where: { id, organization_id, status: 'approved_pending_execution' },
    data: { status: 'executed', execution_key: id, execution_reference: reference, executed_at: new Date() },
  });
  return result.count === 1;
};

export const closePending = (tx: FinancialTx, organization_id: string, id: string, status: Extract<CareFinancialRequestStatus, 'rejected' | 'withdrawn' | 'invalidated'>, decided_by_id?: string, decision_reason?: string | null) =>
  tx.careFinancialRequest.updateMany({
    where: { id, organization_id, status: 'pending', expires_at: { gt: new Date() } },
    data: { status, decided_by_id, decision_reason: decision_reason ?? null, decided_at: new Date() },
  });

export const expirePending = (tx: FinancialTx, organization_id: string, id: string, request_type?: CareFinancialRequestType) =>
  tx.careFinancialRequest.updateMany({
    where: { id, organization_id, ...(request_type ? { request_type } : {}), status: 'pending', expires_at: { lte: new Date() } },
    data: { status: 'expired' },
  });

/** Persist expiry before a decision transaction can reject and roll back its state change. */
export const expirePendingCommitted = (organization_id: string, id: string, request_type: CareFinancialRequestType) =>
  prisma.$transaction((tx) => expirePending(tx, organization_id, id, request_type));

export const expireAll = (tx: FinancialTx, organization_id: string) =>
  tx.careFinancialRequest.updateMany({
    where: { organization_id, status: 'pending', expires_at: { lte: new Date() } },
    data: { status: 'expired' },
  });
