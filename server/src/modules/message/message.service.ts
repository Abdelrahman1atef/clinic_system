import type { CampaignExclusion, MessageChannel, MessageRelatedType, MessageStatus, MessageTemplateType, MessageTrigger, Prisma } from '@prisma/client';
import i18next from '../../config/i18n';
import { logger } from '../../config/logger';
import { AppError, conflict, forbidden, notFound } from '../../shared/errors';
import { SUBJECT_LIMIT, bodyLimit, type MessageLanguage, type PlaceholderValues } from '../../shared/message-placeholders';
import { optOutLineKey } from '../../shared/marketing';
import { isResendable } from '../../shared/message-status';
import { CHANNELS } from '../../shared/channels';
import { channelSourceOf, isChannelAvailable } from '../channel/channel.driver';
import * as limitService from '../limit/limit.service';
import { hit } from '../../shared/rate-limit';
import { personRef, type PersonRef } from '../../shared/person';
import { addDays, isoDate, parseDate, startOfDayInZone, toMinutes, zonedDateTime } from '../../shared/time';
import * as auditService from '../audit/audit.service';
import * as consentService from '../consent/consent.service';
import * as invoiceService from '../invoice/invoice.service';
import * as permissionService from '../permission/permission.service';
import * as templateService from '../message-template/message-template.service';
import * as messageRepository from './message.repository';
import { placeholderValues, placeholdersOf, renderMessage, type NameParts, type RenderData, type Rendered } from './message.render';
import { recipientFor, type Recipient } from './message.recipient';
import { enqueueQuietly } from './message.queue';
import {
  DEFAULT_TAKE, FAIL, MESSAGE_ENTITY_TYPE, PATIENT_RATE_LIMIT, PATIENT_RATE_WINDOW_SECONDS, SKIP, USER_RATE_LIMIT, USER_RATE_WINDOW_SECONDS,
  patientRateKey, userRateKey,
} from './message.constants';
import { runAsOrganization } from '../../shared/request-context';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { prepareMessageGuard } from './message.episode';

/**
 * 023 US1 / US3 (MVP v1.18 §13 rules 11–13, 18–20, research R2/R7/R10/R12): messages to a patient — preview and manual
 * send (Messages Send), the patient's history and the branch's message log (Messages Read; a doctor's summary scope sees
 * their own patients only, not the text of payment messages, and no branch log), resend of a failed or skipped message,
 * and `queueAutomatic` for the scheduler (`communication.triggers.ts`). A message is stored `queued` with its rendered
 * text and sent by the queue worker (`message.queue.ts`); the consent is checked again there.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
  sid?: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

export type Scope = 'all' | 'own' | 'summary' | 'financial';

export interface RelatedRef {
  type: MessageRelatedType;
  id: string;
}

/** contracts/endpoints.md *Messages* `POST /messages/preview` and `/send` body. */
export interface ComposeInput {
  patient_id: string;
  channel: MessageChannel;
  template_id?: string | null;
  body?: string | null;
  subject?: string | null;
  custom_message?: string | null;
  related?: RelatedRef | null;
}

type Template = templateService.Template;
type PatientRow = messageRepository.PatientRow;

interface Related extends RelatedRef {
  branch_id: string;
  appointment?: messageRepository.AppointmentRow;
  encounter?: messageRepository.EncounterRow;
  invoice?: messageRepository.InvoiceRow;
  /** 053 phase 1b (§28 RX17): an issued prescription (sent from the prescription only — the manual routes refuse the type). */
  prescription?: messageRepository.PrescriptionRow;
}

const patientOrThrow = async (patient_id: string, organization_id: string): Promise<PatientRow> => {
  const patient = await messageRepository.findPatient(patient_id, organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  return patient;
};

/** A related record must be the patient's (404 `message.related_not_found` otherwise). */
const loadRelated = async (related: RelatedRef | null | undefined, patient: PatientRow): Promise<Related | null> => {
  if (!related) return null;
  const missing = () => notFound('message.related_not_found');
  switch (related.type) {
    case 'appointment': {
      const appointment = await messageRepository.findPatientAppointment(related.id, patient.id);
      if (!appointment) throw missing();
      return { ...related, branch_id: appointment.branch_id, appointment };
    }
    case 'encounter': {
      const encounter = await messageRepository.findPatientEncounter(related.id, patient.id);
      if (!encounter) throw missing();
      return { ...related, branch_id: encounter.branch_id, encounter };
    }
    case 'invoice': {
      const invoice = await messageRepository.findPatientInvoice(related.id, patient.id, patient.branch.organization_id);
      if (!invoice) throw missing();
      return { ...related, branch_id: invoice.branch_id, invoice };
    }
    case 'prescription': {
      const prescription = await messageRepository.findPatientPrescription(related.id, patient.id, patient.branch.organization_id);
      if (!prescription) throw missing();
      return { ...related, branch_id: prescription.branch_id, prescription };
    }
  }
};

/** The branch the message belongs to: the related record's, else the patient's (data-model `messages.branch_id`). */
const branchOf = async (patient: PatientRow, related: Related | null): Promise<messageRepository.BranchRow> => {
  if (!related || related.branch_id === patient.branch_id) return patient.branch;
  return (await messageRepository.findBranch(related.branch_id)) ?? patient.branch;
};

const languageOf = (value: string | null | undefined): MessageLanguage => (value === 'en' ? 'en' : 'ar');

/** The patient's next scheduled or confirmed appointment from now on (the organisation's clock). */
const nextAppointment = async (patient_id: string, timeZone: string, now: Date) => {
  const { date: today, minutes } = zonedDateTime(now, timeZone);
  const rows = await messageRepository.findUpcomingAppointments(patient_id, parseDate(today));
  return rows.find((r) => isoDate(r.date) > today || toMinutes(r.start_time) >= minutes) ?? null;
};

/** What the text says: a template's subject and body, or the sender's own text (free text = `general`). */
interface Source {
  template: Template | null;
  type: MessageTemplateType;
  language: MessageLanguage;
  subject: string | null;
  body: string;
  variables: readonly string[];
}

const sourceOf = (channel: MessageChannel, template: Template | null, input: { body?: string | null; subject?: string | null }, patient: PatientRow): Source =>
  template
    ? {
        template,
        type: template.type,
        language: languageOf(template.language),
        subject: channel === 'email' ? template.subject : null,
        body: template.body,
        variables: template.variables,
      }
    : {
        template: null,
        type: 'general',
        language: languageOf(patient.preferred_language),
        subject: channel === 'email' ? (input.subject ?? null) : null,
        body: input.body ?? '',
        variables: [],
      };

/**
 * Rule 11: loads only what the text's placeholders need — the related record first, else the patient's next
 * appointment / next follow-up; the doctor of the record the message is about; the amounts from the invoices.
 */
const renderData = async (args: {
  patient: PatientRow;
  branch: messageRepository.BranchRow;
  related: Related | null;
  source: Source;
  custom_message: string | null;
  invoice_amount?: string | number | null;
  now: Date;
}): Promise<RenderData> => {
  const { patient, branch, related, source, now } = args;
  const org = patient.branch.organization;
  const needs = placeholdersOf(source.subject, source.body);
  const wants = (...names: string[]) => names.some((n) => needs.has(n));

  let appointment = related?.appointment ?? null;
  let followUp = related?.encounter ?? null;
  const wantsDoctor = needs.has('doctor_name');
  const followUpFirst = source.type === 'follow_up';
  if (!appointment && (wants('appointment_date', 'appointment_time') || (wantsDoctor && !followUpFirst && !related?.encounter && !related?.prescription))) {
    appointment = await nextAppointment(patient.id, org.timezone, now);
  }
  if (!followUp && (needs.has('follow_up_date') || (wantsDoctor && followUpFirst && !related?.appointment))) {
    followUp = await messageRepository.findNextFollowUp(patient.id, parseDate(zonedDateTime(now, org.timezone).date));
  }

  // The doctor of what the message is about: the related appointment / visit, else the follow-up (follow-up messages)
  // or the next appointment.
  let doctor: NameParts | null = null;
  if (wantsDoctor) {
    // 053 phase 1b (RX17): a prescription's message names its prescriber.
    doctor = related?.prescription?.prescriber ?? related?.appointment?.provider ?? related?.encounter?.provider ??
      (followUpFirst ? (followUp?.provider ?? appointment?.provider) : (appointment?.provider ?? followUp?.provider)) ?? null;
  }

  let invoiceAmount: string | number | null = null;
  let outstanding: string | number | null = null;
  if (wants('invoice_amount', 'outstanding_balance')) {
    const balance = await invoiceService.patientBalance(patient.id, org.id);
    outstanding = balance.outstanding;
    invoiceAmount = args.invoice_amount !== undefined && args.invoice_amount !== null
      ? args.invoice_amount
      : related?.invoice
        ? related.invoice.patient_total.toString()
        : balance.outstanding;
  }

  return {
    language: source.language,
    currency: org.currency,
    patient,
    organization: org,
    branch,
    appointment: appointment ? { date: appointment.date, start_time: appointment.start_time } : null,
    follow_up_date: followUp?.follow_up_date ?? null,
    doctor,
    invoice_amount: invoiceAmount,
    outstanding_balance: outstanding,
    custom_message: args.custom_message,
    prescription: related?.prescription
      ? {
          number: related.prescription.number,
          verification_code: related.prescription.verification_code,
          lines: related.prescription.items.map((item) => ({ ...item, dose: Number(item.dose) })),
        }
      : null,
  };
};

interface Composed {
  patient: PatientRow;
  branch: messageRepository.BranchRow;
  related: Related | null;
  source: Source;
  rendered: Rendered;
  recipient: Recipient;
  consent: consentService.ConsentFlags;
}

const refuse = (status: number, key: string, field: string, params?: Record<string, string | number>) =>
  new AppError(status, key, [{ field, key, ...(params ? { params } : {}) }], params);

/**
 * The template a manual message names: the organisation's (404), not a marketing one (422 — 024 MVP v1.19 §14 rule 13:
 * marketing templates are sent only by campaigns, checked before anything else of the template), active, on the
 * message's channel (422).
 */
const templateFor = async (template_id: string | null | undefined, channel: MessageChannel, organization_id: string): Promise<Template | null> => {
  if (!template_id) return null;
  const template = await templateService.getTemplate(template_id, organization_id);
  if (template.type === 'marketing') throw refuse(422, 'message.marketing_campaign_only', 'template_id');
  if (!template.is_active) throw refuse(422, 'message.template_inactive', 'template_id');
  if (template.channel !== channel) throw refuse(422, 'message.template_channel_mismatch', 'template_id');
  return template;
};

const customMessageOf = (value: string | null | undefined) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

const compose = async (input: ComposeInput, organization_id: string, now: Date): Promise<Composed> => {
  const patient = await patientOrThrow(input.patient_id, organization_id);
  const template = await templateFor(input.template_id, input.channel, organization_id);
  const related = await loadRelated(input.related, patient);
  const branch = await branchOf(patient, related);
  const source = sourceOf(input.channel, template, input, patient);
  const [data, consent] = await Promise.all([
    renderData({ patient, branch, related, source, custom_message: customMessageOf(input.custom_message), now }),
    consentService.forPatient(patient.id),
  ]);
  const rendered = renderMessage(source, placeholderValues(data));
  return { patient, branch, related, source, rendered, recipient: recipientFor(input.channel, patient, patient.branch.country), consent };
};

const consentByChannel = (flags: consentService.ConsentFlags) =>
  Object.fromEntries(CHANNELS.map((c) => [c, consentService.allowsChannel(flags, c)])) as Record<MessageChannel, boolean>;

/**
 * `POST /messages/preview` (Messages Send, FR-006): the rendered text, its recipient and whether it could be sent —
 * consent, recipient and availability of every channel (the dialog disables the others), unfilled placeholders,
 * length and limit. Nothing is stored, nothing is refused for consent or placeholders (the send refuses them).
 */
/** 027 (MVP v1.22 §25 P11): marks every queued message of a suspended or cancelled clinic as skipped. */
export const skipQueuedForOrganization = (organization_id: string): Promise<number> =>
  messageRepository.skipQueuedForOrganization(organization_id, SKIP.organization_suspended);

export const preview = async (input: ComposeInput, actor: Actor, now: Date = new Date()) => {
  const c = await compose(input, actor.organization_id, now);
  const consent = consentByChannel(c.consent);
  return {
    channel: input.channel,
    recipient: c.recipient.recipient,
    recipient_valid: c.recipient.valid,
    consent,
    subject: c.rendered.subject,
    body: c.rendered.body,
    unfilled: c.rendered.unfilled,
    length: c.rendered.body.length,
    limit: bodyLimit(input.channel),
    language: c.source.language,
    template_type: c.source.type,
    template: c.source.template ? { id: c.source.template.id, name: c.source.template.name, type: c.source.template.type, language: c.source.template.language } : null,
    patient_active: c.patient.status === 'active',
    channels: Object.fromEntries(
      await Promise.all(
        CHANNELS.map(async (channel) => {
          const r = recipientFor(channel, c.patient, c.patient.branch.country);
          return [channel, { recipient: r.recipient, recipient_valid: r.valid, consent: consent[channel], available: await isChannelAvailable(actor.organization_id, channel) }];
        })
      )
    ),
  };
};

/** Rule 19 / D10 (research R12): 30 manual messages a minute per user, then 10 a day per patient (the local day). */
export const checkRateLimits = async (user_id: string, patient_id: string, localDate: string, now: Date, options: { perUser?: boolean } = {}): Promise<void> => {
  // 046 (MVP v1.44 §8 rule 30): a bulk reschedule is one deliberate action — its messages skip the per-user minute limit.
  if (options.perUser !== false) {
    const user = await hit(userRateKey(user_id, now), USER_RATE_LIMIT, USER_RATE_WINDOW_SECONDS);
    if (!user.allowed) throw new AppError(429, 'message.rate_limited_user');
  }
  const patient = await hit(patientRateKey(patient_id, localDate), PATIENT_RATE_LIMIT, PATIENT_RATE_WINDOW_SECONDS);
  if (!patient.allowed) throw new AppError(429, 'message.rate_limited_patient');
};

/** contracts/endpoints.md `Message` / `MessageRow`; `withheld` hides the text (a doctor reading a payment message). */
export const presentMessage = (m: messageRepository.MessageRow, withheld = false) => ({
  id: m.id,
  patient: { ...personRef(m.patient), patient_number: m.patient.patient_number },
  channel: m.channel,
  recipient: m.recipient,
  subject: withheld ? null : m.subject,
  body: withheld ? null : m.body,
  body_withheld: withheld,
  status: m.status,
  template: m.template ? { id: m.template.id, name: m.template.name } : null,
  template_type: m.template_type,
  trigger: m.trigger,
  automatic: m.trigger !== null,
  sent_by: m.sender ? personRef(m.sender) : null,
  attempts: m.attempts,
  error_message: m.error_message,
  related: m.related_entity_type && m.related_entity_id ? { type: m.related_entity_type, id: m.related_entity_id } : null,
  resend_of_id: m.resend_of_id,
  /** 024 research R10: the campaign a marketing message belongs to (`null` for every other message). */
  campaign: m.campaign ? { id: m.campaign.id, name: m.campaign.name } : null,
  sent_at: m.sent_at,
  delivered_at: m.delivered_at,
  read_at: m.read_at,
  failed_at: m.failed_at,
  created_at: m.created_at,
});

/**
 * `POST /messages/send` (Messages Send, FR-005–FR-010): renders, checks, stores `queued`, enqueues and audits (a
 * `message` create without the text). Refusals in contracts/endpoints.md order: 404 patient / template / related; 422
 * template inactive or on another channel; 409 inactive patient, channel not set up, opted out; 422 recipient missing or
 * invalid, unfilled placeholder, subject, body too long; 429 rate limits (only a send that passed every other check counts).
 */
export const send = async (
  input: ComposeInput,
  actor: Actor,
  meta: RequestMeta,
  now: Date = new Date(),
  options: { bulk?: boolean; beforeCreate?: (tx: Prisma.TransactionClient) => Promise<void> } = {},
) => {
  if (!input.template_id && !(typeof input.body === 'string' && input.body.trim() !== '')) {
    throw refuse(422, 'message.template_or_body_required', 'body');
  }
  const guard = await prepareMessageGuard(input.related, input.patient_id, actor);
  const c = await compose(input, actor.organization_id, now);
  const channel = input.channel;
  if (c.patient.status !== 'active') throw conflict('message.patient_inactive');
  if (!(await isChannelAvailable(actor.organization_id, channel))) throw new AppError(409, 'message.channel_unavailable', undefined, { channel });
  if (!consentService.allowsChannel(c.consent, channel)) throw new AppError(409, 'message.opted_out', undefined, { channel });
  if (!c.recipient.raw) throw refuse(422, 'message.recipient_missing', 'channel', { channel });
  if (!c.recipient.valid) throw refuse(422, 'message.recipient_invalid', 'channel', { channel });
  if (c.rendered.unfilled.length > 0) {
    throw refuse(422, 'message.placeholder_unfilled', 'body', { placeholders: c.rendered.unfilled.map((p) => `{{${p}}}`).join(', ') });
  }
  if (channel === 'email' && !c.rendered.subject?.trim()) throw refuse(422, 'message.subject_required', 'subject');
  if (c.rendered.subject && c.rendered.subject.length > SUBJECT_LIMIT) {
    throw new AppError(422, 'errors.validation_error', [{ field: 'subject', key: 'validation.max_length', params: { max: SUBJECT_LIMIT } }]);
  }
  const limit = bodyLimit(channel);
  if (c.rendered.body.length > limit) throw refuse(422, 'message.body_too_long', 'body', { limit });
  // E1 (C6-14): the allowance is checked and the row inserted under one lock; the rate limits count only once the allowance has passed.
  const row = await withMonthlyAllowance(actor.organization_id, channel, now, async () => {
    const timeZone = c.patient.branch.organization.timezone;
    const checkLimits = () => checkRateLimits(actor.id, c.patient.id, zonedDateTime(now, timeZone).date, now, { perUser: !options.bulk });
    if (!guard) await checkLimits();
    return messageRepository.create({
      branch_id: c.branch.id,
      patient_id: c.patient.id,
      template_id: c.source.template?.id ?? null,
      template_type: c.source.type,
      sent_by: actor.id,
      channel,
      recipient: c.recipient.recipient as string,
      subject: c.rendered.subject,
      body: c.rendered.body,
      status: 'queued',
      language: c.source.language,
      template_params: c.rendered.params,
      related_entity_type: c.related?.type ?? null,
      related_entity_id: c.related?.id ?? null,
    }, guard ? async (tx) => {
      await guard(tx, c.branch.id, timeZone);
      await options.beforeCreate?.(tx);
      await checkLimits();
    } : options.beforeCreate);
  });
  await enqueueQuietly([row.id], actor.organization_id);
  await auditCreate(row, actor, meta);
  await limitService.noteMessage(actor.organization_id, now);
  return presentMessage(row);
};

/**
 * 028 (MVP v1.23 §25 P37): a manual send or resend at the plan's monthly message allowance is refused — 403
 * `errors.plan_limit_reached` with `{ limit: 'messages_per_month', allowed, used, upgrade_hint }`. Nothing is created and the
 * per-user / per-patient rate limits are not touched.
 */
const withMonthlyAllowance = async <T>(organization_id: string, channel: MessageChannel, now: Date, create: () => Promise<T>): Promise<T> => {
  const outcome = await limitService.withMessageAllowance(
    organization_id,
    { source: 'manual', channelSource: await channelSourceOf(organization_id, channel) },
    now,
    async (verdict): Promise<{ kind: 'refused'; used: number; allowed: number | null } | { kind: 'created'; value: T }> =>
      verdict.decision === 'refuse' ? { kind: 'refused', used: verdict.used, allowed: verdict.allowed } : { kind: 'created', value: await create() }
  );
  if (outcome.kind === 'refused') {
    await limitService.checkThresholds(organization_id, ['messages_per_month'], now);
    throw limitService.messageLimitReached(outcome.used, outcome.allowed as number);
  }
  return outcome.value;
};

/** Research R14: a manual send or a resend is recorded as a `message` create — where it went, never its text. */
const auditCreate = async (row: messageRepository.MessageRow, actor: Actor, meta: RequestMeta) => {
  const after = {
    channel: row.channel,
    recipient: row.recipient,
    template_id: row.template_id,
    template_type: row.template_type,
    related: row.related_entity_type && row.related_entity_id ? { type: row.related_entity_type, id: row.related_entity_id } : null,
    resend_of_id: row.resend_of_id,
  };
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: row.branch_id,
    user_id: actor.id,
    action: 'create',
    entity_type: MESSAGE_ENTITY_TYPE,
    entity_id: row.id,
    description: auditService.describe('create', MESSAGE_ENTITY_TYPE, row.id),
    changes: Object.fromEntries(Object.entries(after).map(([k, v]) => [k, { before: null, after: v }])),
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
};

// ---- resend (US3, rule 18) ----------------------------------------------------------------------------------------

/** The text a resend sends: the message's own, or — a message skipped before it was written — the default template's. */
interface ResendText {
  template_id: string | null;
  subject: string | null;
  body: string;
  language: string;
  params: string[];
}

const relatedOf = (m: { related_entity_type: MessageRelatedType | null; related_entity_id: string | null }): RelatedRef | null =>
  m.related_entity_type && m.related_entity_id ? { type: m.related_entity_type, id: m.related_entity_id } : null;

/**
 * An automatic message skipped when it was created has no text (rule 17: no channel, recipient or template worked). Its
 * resend is written now, as the scheduler would have written it: the default template of its type on its channel (the
 * patient's language, else the other — 409 `message.resend_no_template` without one) and its related record. A value that
 * does not exist is refused as for a manual message (rule 11).
 */
const writeAgain = async (original: messageRepository.ResendSource, patient: PatientRow, now: Date): Promise<ResendText> => {
  const organization_id = patient.branch.organization_id;
  const template = await templateService.findDefault(organization_id, original.template_type, original.channel, languageOf(patient.preferred_language));
  if (!template) throw conflict('message.resend_no_template');
  const related = await loadRelated(relatedOf(original), patient);
  const branch = await branchOf(patient, related);
  const source = sourceOf(original.channel, template, {}, patient);
  const rendered = renderMessage(source, placeholderValues(await renderData({ patient, branch, related, source, custom_message: '', now })));
  if (rendered.unfilled.length > 0) {
    throw refuse(422, 'message.placeholder_unfilled', 'body', { placeholders: rendered.unfilled.map((p) => `{{${p}}}`).join(', ') });
  }
  return { template_id: template.id, subject: rendered.subject, body: rendered.body, language: source.language, params: rendered.params };
};

/** Research R10: a caller whose Messages Read is not full (a doctor's summary) never sees the text of a payment message. */
const readsFully = async (user_id: string): Promise<boolean> =>
  (await permissionService.effectivePermissions(user_id))?.some((p) => p.resource === 'messages' && p.action === 'read' && p.scope === 'all') ?? false;

/**
 * `POST /messages/:id/resend` (Messages Send, rule 18, FR-012): a failed or skipped message of the organisation (404
 * `message.not_found`; 409 `message.not_resendable` otherwise) is sent again as a new queued manual message — the same
 * text, template, related record and channel, to the patient's **current** recipient, `resend_of_id` = the original. The
 * original is never moved. The send's checks apply: 409 inactive patient, channel not set up, opted out; 422 recipient
 * missing / invalid, body too long; 429 rate limits (counted only once every other check passed). Audited as a `message`
 * create without the text.
 */
export const resend = async (id: string, actor: Actor, meta: RequestMeta, now: Date = new Date()) => {
  const original = await messageRepository.findInOrganization(id, actor.organization_id);
  if (!original) throw notFound('message.not_found');
  if (!isResendable(original.status)) throw conflict('message.not_resendable');
  // 024 FR-033 (MVP v1.19 §14 rule 17): a resend would copy a marketing text past the consent, daily-limit, window and
  // cancel rules of campaigns — the owner sends a new campaign instead.
  if (original.campaign_id !== null) throw conflict('message.campaign_not_resendable');
  if (CARE_EPISODE_POLICY_MODE === 'strict' && Boolean(original.related_entity_type) !== Boolean(original.related_entity_id)) {
    throw conflict('errors.care_episode_assignment_required');
  }
  const guard = await prepareMessageGuard(relatedOf(original), original.patient_id, actor);
  const patient = await patientOrThrow(original.patient_id, actor.organization_id);
  const channel = original.channel;
  if (patient.status !== 'active') throw conflict('message.patient_inactive');
  if (!(await isChannelAvailable(actor.organization_id, channel))) throw new AppError(409, 'message.channel_unavailable', undefined, { channel });
  if (!consentService.allowsChannel(await consentService.forPatient(patient.id), channel)) throw new AppError(409, 'message.opted_out', undefined, { channel });
  const recipient = recipientFor(channel, patient, patient.branch.country);
  if (!recipient.raw) throw refuse(422, 'message.recipient_missing', 'channel', { channel });
  if (!recipient.valid) throw refuse(422, 'message.recipient_invalid', 'channel', { channel });

  const text: ResendText = original.body.trim() !== ''
    ? { template_id: original.template_id, subject: original.subject, body: original.body, language: original.language, params: [...original.template_params] }
    : await writeAgain(original, patient, now);
  const limit = bodyLimit(channel);
  if (text.body.length > limit) throw refuse(422, 'message.body_too_long', 'body', { limit });
  const row = await withMonthlyAllowance(actor.organization_id, channel, now, async () => {
    const timeZone = patient.branch.organization.timezone;
    const checkLimits = () => checkRateLimits(actor.id, patient.id, zonedDateTime(now, timeZone).date, now);
    if (!guard) await checkLimits();
    return messageRepository.create({
      branch_id: original.branch_id,
      patient_id: patient.id,
      template_id: text.template_id,
      template_type: original.template_type,
      sent_by: actor.id,
      channel,
      recipient: recipient.recipient as string,
      subject: text.subject,
      body: text.body,
      status: 'queued',
      language: text.language,
      template_params: text.params,
      related_entity_type: original.related_entity_type,
      related_entity_id: original.related_entity_id,
      resend_of_id: original.id,
    }, guard ? async (tx) => {
      await guard(tx, original.branch_id, timeZone);
      await checkLimits();
    } : undefined);
  });
  await enqueueQuietly([row.id], actor.organization_id);
  await auditCreate(row, actor, meta);
  await limitService.noteMessage(actor.organization_id, now);
  const withhold = row.template_type === 'payment_reminder' && !(await readsFully(actor.id));
  return presentMessage(row, withhold);
};

/**
 * `GET /patients/:id/messages` (Messages Read, FR-024, research R10): newest first, paged. A caller whose grant is not
 * full (the doctor's summary scope) reads only their own patients — an appointment or a visit with them — else 403
 * `message.not_own_patient`; the summary scope does not see the text of payment messages (`body_withheld`).
 */
export const patientMessages = async (patient_id: string, actor: Actor, scope: Scope, skip = 0, take = 25) => {
  await patientOrThrow(patient_id, actor.organization_id);
  if (scope !== 'all' && !(await messageRepository.isOwnPatient(patient_id, actor.id))) throw forbidden('message.not_own_patient');
  const withhold = scope === 'summary';
  const [total, rows] = await Promise.all([messageRepository.countForPatient(patient_id), messageRepository.findForPatient(patient_id, skip, take)]);
  return { items: rows.map((m) => presentMessage(m, withhold && m.template_type === 'payment_reminder')), total, skip, take };
};

/** `GET /messages` query (contracts/endpoints.md); dates are `YYYY-MM-DD` local days, both inclusive. */
export interface ListQuery {
  date_from?: string;
  date_to?: string;
  status?: MessageStatus;
  channel?: MessageChannel;
  type?: MessageTemplateType;
  /** `true` / `false` (or `1` / `0`), as the query string carries it. */
  automatic?: boolean | string;
  patient_id?: string;
  skip?: number;
  take?: number;
}

/** An empty query value is no filter. */
const given = <T>(value: T | '' | null | undefined): T | undefined => (value === '' || value === null ? undefined : value);

const flagOf = (value: boolean | string | undefined): boolean | undefined => {
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return undefined;
};

/**
 * `GET /messages` (FR-025, research R10): the messages of the caller's branch, newest first, paged; filtered by the local
 * days `date_from` … `date_to` (the organisation's time zone), status, channel, template type, automatic / manual and
 * patient. Full Messages Read only — the doctor's summary scope has no branch log (403 `message.log_full_scope`).
 */
export const listMessages = async (query: ListQuery, actor: Actor, scope: Scope) => {
  if (scope !== 'all') throw forbidden('message.log_full_scope');
  const timezone = (await messageRepository.findOrganizationTimezone(actor.organization_id)) ?? 'Asia/Riyadh';
  const from = given(query.date_from);
  const to = given(query.date_to);
  const filters: messageRepository.LogFilters = {
    branch_id: actor.branch_id,
    from: from ? startOfDayInZone(from, timezone) : undefined,
    to: to ? startOfDayInZone(addDays(to, 1), timezone) : undefined,
    status: given(query.status),
    channel: given(query.channel),
    template_type: given(query.type),
    automatic: flagOf(query.automatic),
    patient_id: given(query.patient_id),
  };
  const skip = query.skip ?? 0;
  const take = query.take ?? DEFAULT_TAKE;
  const [total, rows] = await Promise.all([messageRepository.countLog(filters), messageRepository.findLog(filters, skip, take)]);
  return { items: rows.map((m) => presentMessage(m)), total, skip, take };
};

// ---- automatic messages (the scheduler, 023 Phases 6–7) ----------------------------------------------------------

export interface AutomaticInput {
  organization_id: string;
  patient_id: string;
  trigger: MessageTrigger;
  /** The trigger's template type (communication `TRIGGER_TEMPLATE_TYPE`). */
  template_type: MessageTemplateType;
  /** Rule 16: `conf:<appointment>`, `r24:<patient>:<date>`, … — unique, so a second run creates nothing. */
  dedup_key: string;
  /** The automation's channel order (rule 14). */
  channels: readonly MessageChannel[];
  /** What the message is about (appointment for confirmations and reminders, encounter for follow-ups, invoice). */
  related?: RelatedRef | null;
  /** Rule 11: overrides `invoice_amount` (the overdue trigger: the sum of the balances of the invoices reaching the mark). */
  invoice_amount?: string | number | null;
}

export type AutomaticResult =
  | { status: 'queued'; message_id: string; channel: MessageChannel }
  | { status: 'skipped'; message_id: string; reason: string }
  | { status: 'failed'; message_id: string; reason: string }
  | { status: 'duplicate' }
  | { status: 'ignored'; reason: 'patient_not_found' | 'patient_inactive' | 'no_channel' };

/** Rule 16: the dedup keys among these that already have a message (the scheduler renders only the others). */
export const existingDedupKeys = (keys: readonly string[]): Promise<Set<string>> => messageRepository.findDedupKeys(keys);

/**
 * Rule 23 (c): how many of the organisation's automatic messages created in [`from`, `to`) failed, per branch id
 * (branches without one are absent) — the daily summary's numbers.
 */
export const failedAutomaticByBranch = (organization_id: string, from: Date, to: Date): Promise<Map<string, number>> =>
  messageRepository.countFailedAutomaticByBranch(organization_id, from, to);

/**
 * Rule 17: when no channel works, the most telling reason — plan limit, opted out, a number or address that is on file but unusable (§21 Comm-2: that
 * one is a FAILURE, audit T2-5), no recipient at all, then no template.
 */
const SKIP_PRIORITY = [SKIP.plan_limit, SKIP.opted_out, FAIL.invalid_recipient, SKIP.no_recipient, SKIP.no_template] as const;

const insertAutomatic = async (data: Parameters<typeof messageRepository.create>[0]) => {
  try {
    return await messageRepository.create(data);
  } catch (err) {
    if (messageRepository.isDuplicateKey(err)) return null;
    throw err;
  }
};

/**
 * Creates one automatic message (rules 11–17, research R5): the first channel of the automation's order that is set up
 * on the server, allowed by the patient's consent, with a usable recipient and an active default template (the patient's
 * language, else the other) — rendered with `custom_message` empty and any value that does not exist as empty text —
 * stored `queued` and enqueued (`enqueue: false` lets the caller enqueue a batch). When no channel works, one `skipped`
 * row with the reason (so staff see why the patient got nothing). The `dedup_key` makes a second call a `duplicate`.
 * An inactive patient, or a server without any of the channels set up, gets no row (`ignored`). Not audited (R14).
 */
const queueAutomaticIn = async (input: AutomaticInput, now: Date = new Date(), options: { enqueue?: boolean } = {}): Promise<AutomaticResult> => {
  const patient = await messageRepository.findPatient(input.patient_id, input.organization_id);
  if (!patient) return { status: 'ignored', reason: 'patient_not_found' };
  if (patient.status !== 'active') return { status: 'ignored', reason: 'patient_inactive' };
  const related = await loadRelated(input.related, patient);
  const branch = await branchOf(patient, related);
  const consent = await consentService.forPatient(patient.id);
  const language = languageOf(patient.preferred_language);
  const base = {
    branch_id: branch.id,
    patient_id: patient.id,
    template_type: input.template_type,
    sent_by: null,
    trigger: input.trigger,
    dedup_key: input.dedup_key,
    related_entity_type: related?.type ?? null,
    related_entity_id: related?.id ?? null,
  };

  const reasons = new Set<string>();
  let firstAvailable: MessageChannel | null = null;
  for (const channel of input.channels) {
    if (!(await isChannelAvailable(input.organization_id, channel))) continue;
    firstAvailable ??= channel;
    if (!consentService.allowsChannel(consent, channel)) {
      reasons.add(SKIP.opted_out);
      continue;
    }
    const recipient = recipientFor(channel, patient, patient.branch.country);
    if (!recipient.valid) {
      // MVP §21 Comm-2 (audit T2-5): a number or address on file that cannot be used is a failure the clinic should fix; none on file is a skip.
      reasons.add(recipient.raw ? FAIL.invalid_recipient : SKIP.no_recipient);
      continue;
    }
    const template = await templateService.findDefault(input.organization_id, input.template_type, channel, language);
    if (!template) {
      reasons.add(SKIP.no_template);
      continue;
    }
    // 028 (P37): the plan's monthly allowance — confirmations and reminders on the clinic's own channel always go out (counted).
    const source = sourceOf(channel, template, {}, patient);
    const data = await renderData({ patient, branch, related, source, custom_message: '', invoice_amount: input.invoice_amount, now });
    const rendered = renderMessage(source, placeholderValues(data), true);
    // E1 (C6-14): the allowance is decided and the row inserted under one lock.
    const made = await limitService.withMessageAllowance(
      input.organization_id,
      { source: input.trigger, channelSource: await channelSourceOf(input.organization_id, channel) },
      now,
      async (verdict) =>
        verdict.decision === 'refuse'
          ? ('refused' as const)
          : insertAutomatic({
              ...base,
              template_id: template.id,
              channel,
              recipient: recipient.recipient as string,
              subject: rendered.subject?.slice(0, SUBJECT_LIMIT) ?? null,
              body: rendered.body.slice(0, bodyLimit(channel)),
              status: 'queued',
              language: source.language,
              template_params: rendered.params,
            })
    );
    if (made === 'refused') {
      reasons.add(SKIP.plan_limit);
      continue;
    }
    const row = made;
    if (!row) return { status: 'duplicate' };
    if (options.enqueue !== false) await enqueueQuietly([row.id], input.organization_id);
    await limitService.noteMessage(input.organization_id, now);
    return { status: 'queued', message_id: row.id, channel };
  }

  if (!firstAvailable) return { status: 'ignored', reason: 'no_channel' };
  const reason = SKIP_PRIORITY.find((r) => reasons.has(r)) as string;
  if (reason === FAIL.invalid_recipient) {
    // Nothing left the clinic and nothing transient can fix it: stored `failed` (no attempts, never retried, never counted in the allowance),
    // so the daily failed summary names it and staff see why; a resend works once the number is corrected.
    const failed = await insertAutomatic({
      ...base,
      template_id: null,
      channel: firstAvailable,
      recipient: '',
      subject: null,
      body: '',
      status: 'failed',
      failed_at: now,
      error_message: reason,
      language,
    });
    if (!failed) return { status: 'duplicate' };
    return { status: 'failed', message_id: failed.id, reason };
  }
  const row = await insertAutomatic({
    ...base,
    template_id: null,
    channel: firstAvailable,
    recipient: '',
    subject: null,
    body: '',
    status: 'skipped',
    error_message: reason,
    language,
  });
  if (!row) return { status: 'duplicate' };
  if (reason === SKIP.plan_limit && limitService.isEssentialAutomation(input.trigger)) await limitService.noteStopped(input.organization_id, now);
  return { status: 'skipped', message_id: row.id, reason };
};

// ---- campaign messages (024, MVP v1.19 §14 rules 14–17, research R10–R11) ------------------------------------------
// The campaign module (`campaign.runner.ts`, its dry run) calls in here; this module never imports it — the worker reads
// a campaign's status through its own message select (research R1).

/**
 * data-model.md `ContentPart`: one language of a campaign's text as the campaign copied it when it was created — a
 * marketing template's subject, body, variables and approved WhatsApp name (`template_id` kept as a snapshot reference,
 * even if the template changes later), or the sender's own text (`template_id` null) — and the custom message.
 */
export interface CampaignText {
  template_id: string | null;
  template_name: string | null;
  subject: string | null;
  body: string;
  variables: string[];
  whatsapp_template_name: string | null;
  custom_message: string | null;
}

/** A campaign's text per language (at least one). */
export type CampaignContent = Partial<Record<MessageLanguage, CampaignText>>;

const otherLanguage = (language: MessageLanguage): MessageLanguage => (language === 'ar' ? 'en' : 'ar');

/** Rule 16: the part a patient receives — their preferred language, else the other (null only for empty content). */
export const partLanguageFor = (preferred_language: string | null | undefined, content: CampaignContent): MessageLanguage | null => {
  const wanted = languageOf(preferred_language);
  if (content[wanted]) return wanted;
  return content[otherLanguage(wanted)] ? otherLanguage(wanted) : null;
};

/** Rule 16: an approved WhatsApp marketing template carries WhatsApp's own *Stop promotions* button — no line is added. */
const sentAsApprovedTemplate = (channel: MessageChannel, part: CampaignText) => channel === 'whatsapp' && !!part.whatsapp_template_name;

/**
 * Research R11: the opt-out line in the message's own language (not the request's) — WhatsApp: reply STOP; SMS and
 * e-mail: call the branch on its phone (else the organisation's — the `{{branch_phone}}` rule), or contact the clinic when
 * neither has one. The values are text, not HTML: i18next must not escape them (a clinic named "A & B").
 */
const optOutLine = (channel: MessageChannel, language: MessageLanguage, values: PlaceholderValues): string => {
  const phone = values.branch_phone ?? null;
  return i18next.getFixedT(language)(optOutLineKey(channel, !!phone), { phone, clinic: values.clinic_name ?? '', interpolation: { escapeValue: false } });
};

/** One campaign text written for one patient. */
export interface CampaignRendered {
  patient: PersonRef;
  language: MessageLanguage;
  subject: string | null;
  /** As it is sent: the rendered text (a value that does not exist written as empty text), a blank line, the opt-out line. */
  body: string;
  /** Placeholders without a value (written as empty text) — the dry run warns about them (FR-011). */
  unfilled: string[];
  /** The values of the part's `variables`, in order (an approved WhatsApp template's parameters). */
  params: string[];
  /** The rendered text alone and the line, so a release can keep the line when a long name passes the channel's limit. */
  main: string;
  line: string | null;
}

const renderCampaignText = async (
  patient: PatientRow, channel: MessageChannel, part: CampaignText, language: MessageLanguage, now: Date
): Promise<CampaignRendered> => {
  const source: Source = {
    template: null,
    type: 'marketing',
    language,
    subject: channel === 'email' ? part.subject : null,
    body: part.body,
    variables: part.variables,
  };
  const data = await renderData({ patient, branch: patient.branch, related: null, source, custom_message: part.custom_message, now });
  const values = placeholderValues(data);
  const rendered = renderMessage(source, values, true);
  const line = sentAsApprovedTemplate(channel, part) ? null : optOutLine(channel, language, values);
  return {
    patient: personRef(patient),
    language,
    subject: rendered.subject,
    body: line ? `${rendered.body}\n\n${line}` : rendered.body,
    unfilled: renderMessage(source, values).unfilled,
    params: rendered.params,
    main: rendered.body,
    line,
  };
};

/**
 * FR-011 (the dry run's samples): a campaign part written for one patient of the organisation in `language`, with the
 * opt-out line — exactly what a release would store before the limit is applied. `null` when the patient does not exist.
 */
export const previewCampaignText = async (
  input: { organization_id: string; patient_id: string; channel: MessageChannel; part: CampaignText; language: MessageLanguage },
  now: Date = new Date()
): Promise<CampaignRendered | null> => {
  const patient = await messageRepository.findPatient(input.patient_id, input.organization_id);
  return patient ? renderCampaignText(patient, input.channel, input.part, input.language, now) : null;
};

/** Rule 16: one marketing message per patient per local day — the 023 unique `dedup_key` enforces it. */
export const campaignDedupKey = (patient_id: string, localDate: string) => `mkt:${patient_id}:${localDate}`;

/**
 * The text within the channel's limit. The dry run refuses a text that does not fit for its sample patient; a longer
 * name at release could still pass the limit — the text is then shortened, never the opt-out line.
 */
const fitted = (text: CampaignRendered, limit: number): string => {
  if (text.body.length <= limit) return text.body;
  if (!text.line) return text.body.slice(0, limit);
  return `${text.main.slice(0, Math.max(0, limit - text.line.length - 2))}\n\n${text.line}`;
};

/** What `campaign.runner.ts` releases. */
export interface CampaignMessageInput {
  organization_id: string;
  campaign_id: string;
  patient_id: string;
  channel: MessageChannel;
  content: CampaignContent;
  /** The campaign's creator (D18: sent in their name). */
  sent_by: string;
}

/** 028 (P37): `held` — the plan's monthly allowance is used up; the campaign waits for quota instead of excluding anyone. */
export type CampaignMessageResult = { status: 'queued'; message_id: string } | { status: 'excluded'; exclusion: CampaignExclusion } | { status: 'held' };

/**
 * Rule 16 (research R10): releases one campaign recipient as a message. The patient is checked again — active, marketing
 * consent, the channel's opt-in, a usable recipient (the reason otherwise, and no row: nothing enters their history) —
 * the part of their language (else the other) is rendered with values that do not exist as empty text, the opt-out line
 * added (unless an approved WhatsApp template), and the message stored `queued` with the campaign, type `marketing`, no
 * trigger, the creator as sender and the daily key `mkt:<patient>:<local date>`. That key is unique: if it exists
 * already, the message is this campaign's for this patient (another runner wrote it — returned as queued, idempotent) or
 * the patient had another marketing message today (`already_contacted_today`). Not enqueued (the runner enqueues its
 * batch), not rate-limited (rule 16 — the manual limits are for one-patient sends), not audited (R18).
 */
const queueCampaignMessageIn = async (input: CampaignMessageInput, now: Date = new Date()): Promise<CampaignMessageResult> => {
  const excluded = (exclusion: CampaignExclusion): CampaignMessageResult => ({ status: 'excluded', exclusion });
  const patient = await messageRepository.findPatient(input.patient_id, input.organization_id);
  if (!patient || patient.status !== 'active') return excluded('patient_inactive');
  const consent = await consentService.forPatient(patient.id);
  if (!consent.marketing_opt_in) return excluded('no_marketing_consent');
  if (!consentService.allowsChannel(consent, input.channel)) return excluded('channel_opted_out');
  const recipient = recipientFor(input.channel, patient, patient.branch.country);
  if (!recipient.valid || !recipient.recipient) return excluded('no_recipient');
  const language = partLanguageFor(patient.preferred_language, input.content);
  if (!language) throw new Error(`campaign ${input.campaign_id} has no text`);
  const part = input.content[language] as CampaignText;
  const text = await renderCampaignText(patient, input.channel, part, language, now);
  const dedup_key = campaignDedupKey(patient.id, zonedDateTime(now, patient.branch.organization.timezone).date);
  // E1 (C6-14): the allowance is decided and the row inserted under one lock; a campaign at the cap holds instead of excluding anyone.
  const { id: patientId, branch_id: branchId } = patient;
  const to = recipient.recipient;
  return limitService.withMessageAllowance(
    input.organization_id,
    { source: 'campaign', channelSource: await channelSourceOf(input.organization_id, input.channel) },
    now,
    async (verdict): Promise<CampaignMessageResult> => {
      if (verdict.decision === 'refuse') return { status: 'held' };
      try {
        const row = await messageRepository.create({
          branch_id: branchId,
          patient_id: patientId,
          campaign_id: input.campaign_id,
          template_id: part.template_id,
          template_type: 'marketing',
          sent_by: input.sent_by,
          trigger: null,
          dedup_key,
          channel: input.channel,
          recipient: to,
          subject: text.subject?.slice(0, SUBJECT_LIMIT) ?? null,
          body: fitted(text, bodyLimit(input.channel)),
          status: 'queued',
          language,
          template_params: text.params,
        });
        return { status: 'queued', message_id: row.id };
      } catch (err) {
        if (!messageRepository.isDuplicateKey(err)) throw err;
        const existing = await messageRepository.findByDedupKey(dedup_key);
        if (existing && existing.campaign_id === input.campaign_id && existing.patient_id === patientId) return { status: 'queued', message_id: existing.id };
        return excluded('already_contacted_today');
      }
    }
  );
};

/**
 * E1 (audit MSG-08, decision D7): after a STOP the opt-out is confirmed once - one WhatsApp text in the patient's language, queued like any other
 * message (consent, window and expiry are checked by the worker). The caller names ONE patient per STOP (the webhook tries the switched-off
 * patients in turn until one can take it), so the sender gets a single confirmation even when the stop reached several clinics. Nothing when WhatsApp
 * is not set up, the patient has no usable number or is inactive. Never throws: a confirmation is a courtesy, the opt-out already happened.
 */
export const queueOptOutConfirmation = (patient_id: string, organization_id: string, now: Date = new Date(), options: { nameClinic?: boolean } = {}): Promise<boolean> =>
  runAsOrganization(organization_id, () => queueOptOutConfirmationIn(patient_id, organization_id, now, options));

const queueOptOutConfirmationIn = async (patient_id: string, organization_id: string, now: Date, options: { nameClinic?: boolean }): Promise<boolean> => {
  try {
    const patient = await messageRepository.findPatient(patient_id, organization_id);
    if (!patient || patient.status !== 'active') return false;
    if (!(await isChannelAvailable(organization_id, 'whatsapp'))) return false;
    const recipient = recipientFor('whatsapp', patient, patient.branch.country);
    if (!recipient.valid) return false;
    const language = languageOf(patient.preferred_language);
    const row = await messageRepository.create({
      branch_id: patient.branch_id,
      patient_id: patient.id,
      template_type: 'general',
      sent_by: null,
      channel: 'whatsapp',
      recipient: recipient.recipient as string,
      // The words STOP / CANCEL / END can mean "cancel my appointment": the text says that only promotions stopped and where to go for an appointment.
      // It names the clinic when the stop reached exactly one, and is generic when it reached several.
      body: (options.nameClinic
        ? i18next.getFixedT(language)('campaign.opt_out_confirmed_clinic', { clinic: (language === 'ar' ? patient.branch.organization.name_ar : null) || patient.branch.organization.name, interpolation: { escapeValue: false } })
        : i18next.getFixedT(language)('campaign.opt_out_confirmed')
      ).slice(0, bodyLimit('whatsapp')),
      status: 'queued',
      language,
      dedup_key: `optout-confirm:${patient.id}:${isoDate(now)}`,
    });
    await enqueueQuietly([row.id], organization_id);
    return true;
  } catch (err) {
    logger.warn('Opt-out confirmation could not be queued', { patient_id, organization_id, error: (err as Error).message });
    return false;
  }
};

/** 028: an automatic message is created as the organisation it names (row-level security). */
export const queueAutomatic = (input: AutomaticInput, now: Date = new Date(), options: { enqueue?: boolean } = {}): Promise<AutomaticResult> =>
  runAsOrganization(input.organization_id, () => queueAutomaticIn(input, now, options));

/** 028: a campaign message is created as the organisation it names (row-level security). */
export const queueCampaignMessage = (input: CampaignMessageInput, now: Date = new Date()): Promise<CampaignMessageResult> =>
  runAsOrganization(input.organization_id, () => queueCampaignMessageIn(input, now));

/**
 * 046 (MVP v1.44 §8 rule 30): one message to a patient on the clinic's first channel — WhatsApp, then SMS, then e-mail — that
 * is available, allowed by their consent and has their contact, with the clinic's default template of that type and channel in
 * their language. Sent as the actor's manual message (counted, audited, the per-patient limit applies); `false` when no channel
 * could take it.
 */
export const sendFirstAvailable = async (
  input: { patient_id: string; template_type: MessageTemplateType; custom_message?: string | null; related?: RelatedRef | null },
  actor: Actor,
  meta: RequestMeta,
  now: Date = new Date()
): Promise<boolean> => {
  const patient = await messageRepository.findPatient(input.patient_id, actor.organization_id);
  if (!patient) return false;
  const language = languageOf(patient.preferred_language);
  for (const channel of CHANNELS) {
    if (!(await isChannelAvailable(actor.organization_id, channel))) continue;
    const template = await templateService.findDefault(actor.organization_id, input.template_type, channel, language);
    if (!template) continue;
    try {
      await send({ patient_id: patient.id, channel, template_id: template.id, custom_message: input.custom_message ?? null, related: input.related ?? null }, actor, meta, now, { bulk: true });
      return true;
    } catch (err) {
      if (err instanceof AppError && err.status < 500) continue;
      throw err;
    }
  }
  return false;
};
