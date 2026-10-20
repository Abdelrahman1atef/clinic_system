import type { DataRequestChannel, DataRequestStatus, DataRequestType, DataSubjectRequest, DataSubjectRequestEvent } from '@prisma/client';
import { AppError, notFound, validationError } from '../../shared/errors';
import { runAsOrganization } from '../../shared/request-context';
import * as auditService from '../audit/audit.service';
import { notifyClinic } from '../lifecycle/lifecycle.notices';
import { registerLifecycleStep } from '../lifecycle/lifecycle.service';
import * as platformRepo from '../platform-lifecycle/platform-lifecycle.repository';
import * as repo from './data-request.repository';

/**
 * 034 (MVP v1.30 §25 L11): PDPL data-subject requests — recorded by Owners and Admins, due 30 days after receipt,
 * extendable once by 30 days with a reason, refused only with a reason, reminded 7 days before and flagged when
 * overdue. Erasure requests carry the medical-record retention note. Recording a request erases nothing.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
export const DUE_DAYS = 30;
export const EXTENSION_DAYS = 30;
export const REMIND_DAYS_BEFORE = 7;

const OPEN: DataRequestStatus[] = ['received', 'in_progress'];
const NEXT: Record<DataRequestStatus, DataRequestStatus[]> = {
  received: ['in_progress', 'completed', 'refused'],
  in_progress: ['completed', 'refused'],
  completed: [],
  refused: [],
};

export interface Actor {
  id: string;
  organization_id: string;
}

export interface Meta {
  ip_address: string | null;
  user_agent: string | null;
}

const dayOf = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
const isoDay = (at: Date) => dayOf(at).toISOString().slice(0, 10);
const addDays = (at: Date, days: number) => new Date(dayOf(at).getTime() + days * DAY_MS);

type Names = Map<string, { patient_number: string; name: string }>;

export const present = (row: DataSubjectRequest, names: Names, today: Date, events?: DataSubjectRequestEvent[]) => {
  const patient = row.patient_id ? names.get(row.patient_id) : undefined;
  const open = OPEN.includes(row.status);
  return {
    id: row.id,
    patient_id: row.patient_id,
    patient_name: patient?.name ?? null,
    patient_file_number: patient?.patient_number ?? row.patient_file_number,
    requester_name: row.requester_name,
    type: row.type,
    channel: row.channel,
    received_at: isoDay(row.received_at),
    due_at: isoDay(row.due_at),
    extended_at: row.extended_at,
    extension_reason: row.extension_reason,
    status: row.status,
    decision_reason: row.decision_reason,
    notes: row.notes,
    decided_at: row.decided_at,
    created_at: row.created_at,
    overdue: open && dayOf(row.due_at) < dayOf(today),
    days_left: open ? Math.round((dayOf(row.due_at).getTime() - dayOf(today).getTime()) / DAY_MS) : null,
    can_extend: open && !row.extended_at,
    retention_note: row.type === 'erasure',
    ...(events ? { events: events.map((e) => ({ action: e.action, from_status: e.from_status, to_status: e.to_status, reason: e.reason, user_id: e.user_id, created_at: e.created_at })) } : {}),
  };
};

const namesFor = async (organization_id: string, rows: DataSubjectRequest[]): Promise<Names> => {
  const ids = [...new Set(rows.map((r) => r.patient_id).filter((id): id is string => !!id))];
  const found = await repo.patientNames(organization_id, ids);
  return new Map(found.map((p) => [p.id, { patient_number: p.patient_number, name: `${p.first_name} ${p.last_name}`.trim() }]));
};

const audit = (actor: Actor, meta: Meta, entity_id: string, action: 'create' | 'update', description: string) =>
  auditService.record({
    organization_id: actor.organization_id,
    user_id: actor.id,
    action,
    entity_type: 'data_subject_request',
    entity_id,
    description,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

export interface ListQuery {
  status?: DataRequestStatus;
  type?: DataRequestType;
  overdue?: boolean;
}

export const list = (actor: Actor, query: ListQuery, now = new Date()) =>
  runAsOrganization(actor.organization_id, async () => {
    const rows = await repo.list(actor.organization_id, { status: query.status, type: query.type, overdueBefore: query.overdue ? dayOf(now) : undefined });
    const names = await namesFor(actor.organization_id, rows);
    return rows.map((r) => present(r, names, now));
  });

export const get = (actor: Actor, id: string, now = new Date()) =>
  runAsOrganization(actor.organization_id, async () => {
    const row = await repo.find(actor.organization_id, id);
    if (!row) throw notFound('errors.data_request_not_found');
    return present(row, await namesFor(actor.organization_id, [row]), now, row.events);
  });

export interface CreateInput {
  patient_id?: string | null;
  requester_name?: string | null;
  type: DataRequestType;
  channel: DataRequestChannel;
  received_at: string;
  notes?: string | null;
}

export const create = (actor: Actor, input: CreateInput, meta: Meta, now = new Date()) =>
  runAsOrganization(actor.organization_id, async () => {
    let fileNumber: string | null = null;
    if (input.patient_id) {
      const patient = await repo.patientBrief(actor.organization_id, input.patient_id);
      if (!patient) throw validationError([{ field: 'patient_id', key: 'errors.patient_not_found' }]);
      fileNumber = patient.patient_number;
    } else if (!input.requester_name?.trim()) {
      throw validationError([{ field: 'requester_name', key: 'errors.data_request_requester_required' }]);
    }
    const received = dayOf(new Date(`${input.received_at.slice(0, 10)}T00:00:00.000Z`));
    if (received > dayOf(now)) throw validationError([{ field: 'received_at', key: 'validation.future_date' }]);
    const row = await repo.create(
      {
        organization_id: actor.organization_id,
        patient_id: input.patient_id ?? null,
        patient_file_number: fileNumber,
        requester_name: input.requester_name?.trim() || null,
        type: input.type,
        channel: input.channel,
        received_at: received,
        due_at: addDays(received, DUE_DAYS),
        notes: input.notes?.trim() || null,
        created_by: actor.id,
      },
      { action: 'created', to_status: 'received', user_id: actor.id },
    );
    void audit(actor, meta, row.id, 'create', `create data_subject_request ${row.id} (${row.type})`);
    return get(actor, row.id, now);
  });

export interface UpdateInput {
  status?: DataRequestStatus;
  decision_reason?: string | null;
  notes?: string | null;
}

export const update = (actor: Actor, id: string, input: UpdateInput, meta: Meta, now = new Date()) =>
  runAsOrganization(actor.organization_id, async () => {
    const row = await repo.find(actor.organization_id, id);
    if (!row) throw notFound('errors.data_request_not_found');
    const events: Parameters<typeof repo.update>[3] = [];
    const data: Parameters<typeof repo.update>[2] = { updated_by: actor.id };
    if (input.status && input.status !== row.status) {
      if (!OPEN.includes(row.status)) throw new AppError(409, 'errors.data_request_closed', { code: 'data_request_closed' });
      if (!NEXT[row.status].includes(input.status)) throw new AppError(409, 'errors.status_transition_invalid');
      const reason = input.decision_reason?.trim() || null;
      if (input.status === 'refused' && !reason) throw validationError([{ field: 'decision_reason', key: 'errors.data_request_reason_required' }]);
      data.status = input.status;
      if (input.status === 'completed' || input.status === 'refused') {
        data.decided_at = now;
        data.decision_reason = reason;
      }
      events.push({ action: 'status_changed', from_status: row.status, to_status: input.status, reason, user_id: actor.id });
    } else if (input.decision_reason !== undefined && !OPEN.includes(row.status)) {
      throw new AppError(409, 'errors.data_request_closed', { code: 'data_request_closed' });
    }
    if (input.notes !== undefined && (input.notes?.trim() || null) !== row.notes) {
      data.notes = input.notes?.trim() || null;
      events.push({ action: 'note', user_id: actor.id });
    }
    if (events.length) {
      await repo.update(id, actor.organization_id, data, events);
      void audit(actor, meta, id, 'update', `update data_subject_request ${id}${data.status ? ` status ${row.status} -> ${data.status}` : ''}`);
    }
    return get(actor, id, now);
  });

export const extend = (actor: Actor, id: string, reason: string, meta: Meta, now = new Date()) =>
  runAsOrganization(actor.organization_id, async () => {
    const row = await repo.find(actor.organization_id, id);
    if (!row) throw notFound('errors.data_request_not_found');
    if (!OPEN.includes(row.status)) throw new AppError(409, 'errors.data_request_closed', { code: 'data_request_closed' });
    if (row.extended_at) throw new AppError(409, 'errors.data_request_already_extended', { code: 'data_request_already_extended' });
    const due = addDays(row.due_at, EXTENSION_DAYS);
    await repo.update(id, actor.organization_id, { due_at: due, extended_at: now, extension_reason: reason.trim(), updated_by: actor.id }, [
      { action: 'extended', reason: reason.trim(), user_id: actor.id },
    ]);
    void audit(actor, meta, id, 'update', `update data_subject_request ${id} extended to ${isoDay(due)}`);
    return get(actor, id, now);
  });

/** The daily step: a reminder 7 days before the due date, and an overdue notice, each once per request. */
export const remind = async (now: Date): Promise<Record<string, number>> => {
  let due = 0;
  let overdue = 0;
  for (const row of await platformRepo.dataRequestsDueOn(addDays(now, REMIND_DAYS_BEFORE))) {
    if (await notifyClinic(row.organization_id, 'data_request_due', { date: isoDay(row.due_at) }, `${row.id}:due:${isoDay(row.due_at)}`)) due += 1;
  }
  for (const row of await platformRepo.dataRequestsOverdue(dayOf(now))) {
    if (await notifyClinic(row.organization_id, 'data_request_overdue', { date: isoDay(row.due_at) }, `${row.id}:overdue:${isoDay(row.due_at)}`)) overdue += 1;
  }
  return { due, overdue };
};

registerLifecycleStep('data-requests', remind);
