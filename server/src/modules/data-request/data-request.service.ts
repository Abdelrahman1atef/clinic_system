import type { DataRequestChannel, DataRequestStatus, DataRequestType, DataSubjectRequest, DataSubjectRequestEvent } from '@prisma/client';
import { logger } from '../../config/logger';
import { AppError, notFound, validationError } from '../../shared/errors';
import { runAsOrganization } from '../../shared/request-context';
import { dateInZone } from '../../shared/time';
import * as auditService from '../audit/audit.service';
import { notifyClinic } from '../lifecycle/lifecycle.notices';
import { registerLifecycleStep } from '../lifecycle/lifecycle.service';
import * as platformRepo from '../platform-lifecycle/platform-lifecycle.repository';
import * as repo from './data-request.repository';
import { buildPatientRecord, sweepRecordFolders } from './data-request.record';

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

type Names = Map<string, { patient_number: string; name: string; name_ar: string | null }>;

export const present = (row: DataSubjectRequest, names: Names, today: Date, events?: DataSubjectRequestEvent[]) => {
  const patient = row.patient_id ? names.get(row.patient_id) : undefined;
  const open = OPEN.includes(row.status);
  return {
    id: row.id,
    patient_id: row.patient_id,
    patient_name: patient?.name ?? null,
    // The Arabic name when the patient has one (the Arabic page shows it), as everywhere else patients are named.
    patient_name_ar: patient?.name_ar ?? null,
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
  return new Map(
    found.map((p) => [
      p.id,
      {
        patient_number: p.patient_number,
        name: `${p.first_name} ${p.last_name}`.trim(),
        name_ar: p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}`.trim() : null,
      },
    ])
  );
};

const audit = (actor: Actor, meta: Meta, entity_id: string, action: 'create' | 'update', description: string, changes: Record<string, { before: unknown; after: unknown }> | null = null) =>
  auditService.record({
    organization_id: actor.organization_id,
    user_id: actor.id,
    action,
    entity_type: 'data_subject_request',
    entity_id,
    description,
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/** The clinic's calendar day (its time zone) as a UTC-midnight date — never the server's: 00:30 in Riyadh is still yesterday in UTC. */
const clinicToday = async (organization_id: string, now: Date): Promise<Date> =>
  new Date(`${dateInZone(now, await repo.timezoneOf(organization_id))}T00:00:00.000Z`);

export interface ListQuery {
  status?: DataRequestStatus;
  type?: DataRequestType;
  overdue?: boolean;
}

export const list = (actor: Actor, query: ListQuery, now = new Date()) =>
  runAsOrganization(actor.organization_id, async () => {
    const today = await clinicToday(actor.organization_id, now);
    const rows = await repo.list(actor.organization_id, { status: query.status, type: query.type, overdueBefore: query.overdue ? today : undefined });
    const names = await namesFor(actor.organization_id, rows);
    return rows.map((r) => present(r, names, today));
  });

export const get = (actor: Actor, id: string, now = new Date()) =>
  runAsOrganization(actor.organization_id, async () => {
    const row = await repo.find(actor.organization_id, id);
    if (!row) throw notFound('errors.data_request_not_found');
    return present(row, await namesFor(actor.organization_id, [row]), await clinicToday(actor.organization_id, now), row.events);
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
    if (received > (await clinicToday(actor.organization_id, now))) throw validationError([{ field: 'received_at', key: 'validation.future_date' }]);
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
      // §25 L20: what changed, before and after (a note overwritten later is still in the log).
      const changes: Record<string, { before: unknown; after: unknown }> = {};
      for (const field of ['status', 'decision_reason', 'notes'] as const) {
        if (data[field] !== undefined && data[field] !== row[field]) changes[field] = { before: row[field], after: data[field] };
      }
      void audit(actor, meta, id, 'update', `update data_subject_request ${id}${data.status ? ` status ${row.status} -> ${data.status}` : ''}`, changes);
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
    void audit(actor, meta, id, 'update', `update data_subject_request ${id} extended to ${isoDay(due)}`, { due_at: { before: isoDay(row.due_at), after: isoDay(due) } });
    return get(actor, id, now);
  });

/**
 * The daily step: a reminder once a request is due within 7 days (so one recorded late, or a missed run, still gets
 * it), and an overdue notice — each once per request and due date. One clinic's failure never stops the others.
 */
export const remind = async (now: Date): Promise<Record<string, number>> => {
  const counts = { due: 0, overdue: 0, errors: 0 };
  const send = async (what: 'due' | 'overdue', row: { id: string; organization_id: string; due_at: Date }) => {
    try {
      if (await notifyClinic(row.organization_id, `data_request_${what}`, { date: isoDay(row.due_at) }, `${row.id}:${what}:${isoDay(row.due_at)}`)) counts[what] += 1;
    } catch (err) {
      counts.errors += 1;
      logger.warn('Data request notice failed', { requestId: row.id, notice: what, error: (err as Error).message });
    }
  };
  for (const row of await platformRepo.dataRequestsDueBetween(dayOf(now), addDays(now, REMIND_DAYS_BEFORE))) await send('due', row);
  for (const row of await platformRepo.dataRequestsOverdue(dayOf(now))) await send('overdue', row);
  return counts;
};

registerLifecycleStep('data-requests', remind);
// CLN-11 review: a crash can leave a patient's unencrypted record in the temp folder - the daily run removes any older than an hour.
registerLifecycleStep('patient-record-folders', async (now) => ({ removed: await sweepRecordFolders(now) }));

/**
 * Audit CLN-11 - `GET /data-requests/:id/record`: the whole record of the patient an ACCESS request names, as a download (audited as an export of the request). Only an
 * access request that names a patient, and not a refused one; recording the request still erases and changes nothing.
 */
export const record = (actor: Actor, id: string, meta: Meta) =>
  runAsOrganization(actor.organization_id, async () => {
    const request = await repo.find(actor.organization_id, id);
    if (!request) throw notFound('errors.data_request_not_found');
    if (request.type !== 'access') throw new AppError(409, 'errors.data_request_record_not_access');
    if (request.status === 'refused') throw new AppError(409, 'errors.data_request_record_refused');
    if (!request.patient_id) throw new AppError(409, 'errors.data_request_record_no_patient');
    const number = (await repo.patientNumberOf(actor.organization_id, request.patient_id)) ?? request.patient_id;
    const archive = await buildPatientRecord(actor.organization_id, request.patient_id, number);
    await auditService.record({
      organization_id: actor.organization_id,
      user_id: actor.id,
      action: 'export',
      entity_type: 'data_subject_request',
      entity_id: request.id,
      description: `data_request.record_export:${number}`,
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
    });
    return { stream: archive.stream, size: archive.size, mimeType: 'application/gzip', fileName: archive.fileName };
  });
