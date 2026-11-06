import { Readable } from 'stream';
import { AppError } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import * as repo from './clinic-einvoice.repository';
import * as onboarding from './clinic-einvoice.onboarding';
import { decide } from './clinic-einvoice.gate';
import { ENTITY_TYPE, EXPIRY_NOTICE_DAYS, ONBOARDING_STEPS, type Environment, type OnboardingStep } from './clinic-einvoice.constants';

/**
 * 063 (MVP v1.63 §12 rule 43; contracts/api.md): the clinic's e-invoicing settings, onboarding state, switch, emergency switch and document reads.
 * Nothing here returns a key, secret, OTP or request: answers carry only the public unit select and the document list select.
 */
export type Actor = onboarding.Actor;
export interface Meta {
  ip_address?: string | null;
  user_agent?: string | null;
}

const DAY_MS = 86_400_000;
const SETTINGS_FIELDS = ['vat_number', 'legal_name', 'legal_name_en', 'address_building', 'address_street', 'address_district', 'address_city', 'address_postal', 'cr_number', 'insurer_share_mode', 'environment'] as const;

const record = (actor: Actor, meta: Meta, action: string, changes: Record<string, unknown>) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id ?? undefined,
    user_id: actor.id,
    action: 'update',
    entity_type: ENTITY_TYPE,
    entity_id: actor.organization_id,
    description: `einvoice.${action}`,
    changes: changes as never,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

const publicSettings = (s: NonNullable<Awaited<ReturnType<typeof repo.findSettings>>> | null) =>
  s && {
    enabled: s.enabled,
    environment: s.environment,
    vat_number: s.vat_number,
    legal_name: s.legal_name,
    legal_name_en: s.legal_name_en,
    address_building: s.address_building,
    address_street: s.address_street,
    address_district: s.address_district,
    address_city: s.address_city,
    address_postal: s.address_postal,
    cr_number: s.cr_number,
    insurer_share_mode: s.insurer_share_mode,
    emergency_phase1: s.emergency_phase1,
    emergency_phase1_since: s.emergency_phase1_since,
  };

/** Each onboarding step's state for the screen: done / current / todo. */
const stepsOf = (settings: Awaited<ReturnType<typeof repo.findSettings>>, unit: Awaited<ReturnType<typeof repo.findLatestUnit>>): { step: OnboardingStep; state: 'done' | 'current' | 'todo' }[] => {
  const live = unit && unit.status !== 'revoked';
  const done: Record<OnboardingStep, boolean> = {
    tax_details: onboarding.missingTaxDetails(settings).length === 0,
    unit: !!live,
    compliance_csid: !!live && unit!.status !== 'registered',
    compliance_checks: !!live && unit!.status === 'onboarded',
    production_csid: !!live && unit!.status === 'onboarded',
  };
  let currentSeen = false;
  return ONBOARDING_STEPS.map((step) => {
    if (done[step]) return { step, state: 'done' as const };
    if (!currentSeen) {
      currentSeen = true;
      return { step, state: 'current' as const };
    }
    return { step, state: 'todo' as const };
  });
};

export const getStatus = async (actor: Actor, now = new Date()) => {
  const settings = await repo.findSettings(actor.organization_id);
  const environment = (settings?.environment ?? 'sandbox') as Environment;
  const unit = await repo.findLatestUnit(actor.organization_id, environment);
  const [counts, oldest, attention] = await Promise.all([
    repo.countByStatus(actor.organization_id),
    repo.oldestPending(actor.organization_id),
    // The worklist only matters to a clinic that issues e-invoices; any other clinic is told nothing.
    settings?.enabled ? repo.findAttention(actor.organization_id) : Promise.resolve({ exempt: [], noId: [] }),
  ]);
  const daysLeft = unit?.certificate_expires_at ? Math.floor((unit.certificate_expires_at.getTime() - now.getTime()) / DAY_MS) : null;
  return {
    settings: publicSettings(settings),
    unit: unit && { ...unit, last_icv: String(unit.last_icv) },
    decision: decide({ settings, unit, now }),
    certificate: { expires_at: unit?.certificate_expires_at ?? null, days_left: daysLeft, notice_days: EXPIRY_NOTICE_DAYS, expired: daysLeft !== null && daysLeft < 0 },
    counts: { pending: counts.pending ?? 0, reported: counts.reported ?? 0, cleared: counts.cleared ?? 0, rejected: counts.rejected ?? 0 },
    oldest_pending_at: oldest?.first_pending_at ?? null,
    steps: stepsOf(settings, unit),
    missing_tax_details: onboarding.missingTaxDetails(settings),
    // T045 (FR-029, FR-032): what would refuse an issue, for the Owner and the Accountant to fix before the desk meets it.
    attention: {
      exempt_lines: attention.exempt.map((i) => ({ invoice_id: i.id, services: [...new Set(i.items.map((l) => l.description))] })),
      missing_buyer_ids: attention.noId.map((i) => ({ invoice_id: i.id, patient_id: i.patient.id, patient_number: i.patient.patient_number, name: `${i.patient.first_name} ${i.patient.last_name}`.trim() })),
    },
  };
};

export const updateSettings = async (actor: Actor, input: Record<string, unknown>, meta: Meta) => {
  const before = await repo.findSettings(actor.organization_id);
  // The insurer split waits for the owner's answer to Open decision A (T049-T051): a clinic cannot switch to a mode that would refuse every issue.
  if (input.insurer_share_mode === 'split') throw new AppError(409, 'einvoicing.split_not_built');
  if (input.environment && before && input.environment !== before.environment) {
    if (await repo.findLiveUnit(actor.organization_id, before.environment as Environment)) throw new AppError(409, 'einvoicing.environment_locked');
    if (before.enabled) throw new AppError(409, 'einvoicing.switch_on');
  }
  const data: Record<string, unknown> = {};
  for (const key of SETTINGS_FIELDS) if (input[key] !== undefined) data[key] = input[key];
  const after = await repo.upsertSettings(actor.organization_id, { ...data, updated_by: actor.id });
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of SETTINGS_FIELDS) if (data[key] !== undefined && (before as never as Record<string, unknown> | null)?.[key] !== (after as never as Record<string, unknown>)[key]) changes[key] = { before: (before as never as Record<string, unknown> | null)?.[key] ?? null, after: (after as never as Record<string, unknown>)[key] };
  await record(actor, meta, 'settings', changes);
  return getStatus(actor);
};

export const start = async (actor: Actor, meta: Meta) => {
  const unit = await onboarding.start(actor);
  await record(actor, meta, 'onboarding.start', { unit: { before: null, after: unit.id } });
  return { unit: { ...unit, last_icv: String(unit.last_icv) } };
};

export const complianceCsid = async (actor: Actor, otp: string, meta: Meta) => {
  const unit = await onboarding.complianceCsid(actor, otp);
  await record(actor, meta, 'onboarding.compliance_csid', { status: { before: 'registered', after: 'compliance' } });
  return { unit: unit && { ...unit, last_icv: String(unit.last_icv) } };
};

export const complianceChecks = async (actor: Actor, meta: Meta) => {
  const result = await onboarding.complianceChecks(actor);
  await record(actor, meta, 'onboarding.compliance_checks', { passed: { before: null, after: result.passed } });
  return result;
};

export const productionCsid = async (actor: Actor, meta: Meta) => {
  const unit = await onboarding.productionCsid(actor);
  await record(actor, meta, 'onboarding.production_csid', { status: { before: 'compliance', after: 'onboarded' } });
  return { unit: unit && { ...unit, last_icv: String(unit.last_icv) } };
};

export const renew = async (actor: Actor, otp: string, meta: Meta) => {
  const unit = await onboarding.renew(actor, otp);
  await record(actor, meta, 'certificate.renew', { certificate_expires_at: { before: null, after: unit?.certificate_expires_at ?? null } });
  return { unit: unit && { ...unit, last_icv: String(unit.last_icv) } };
};

export const revoke = async (actor: Actor, reason: string, meta: Meta) => {
  const unit = await onboarding.revoke(actor);
  // A revoked certificate leaves the switch on; the gate then blocks issuing (or the emergency switch applies) - the Owner is told which.
  await record(actor, meta, 'certificate.revoke', { status: { before: 'onboarded', after: 'revoked' }, reason: { before: null, after: reason } });
  return { unit: unit && { ...unit, last_icv: String(unit.last_icv) } };
};

/** The per-clinic switch: on needs an onboarded, unexpired unit, SAR and complete tax details. */
export const setSwitch = async (actor: Actor, enabled: boolean, meta: Meta, now = new Date()) => {
  const settings = await repo.findSettings(actor.organization_id);
  if (enabled) {
    const missing = onboarding.missingTaxDetails(settings);
    if (missing.length > 0) throw new AppError(422, 'einvoicing.tax_details_incomplete', { fields: missing });
    const unit = await repo.findLatestUnit(actor.organization_id, settings!.environment as Environment);
    if (!unit || unit.status !== 'onboarded' || !unit.certificate_expires_at || unit.certificate_expires_at.getTime() <= now.getTime()) throw new AppError(409, 'einvoicing.not_onboarded');
    if (await repo.organizationCurrency(actor.organization_id) !== 'SAR') throw new AppError(409, 'einvoicing.currency_unsupported');
  }
  await repo.upsertSettings(actor.organization_id, { enabled, updated_by: actor.id });
  await record(actor, meta, 'switch', { enabled: { before: settings?.enabled ?? false, after: enabled } });
  return getStatus(actor, now);
};

export const setEmergency = async (actor: Actor, on: boolean, reason: string, meta: Meta, now = new Date()) => {
  const settings = await repo.findSettings(actor.organization_id);
  if (!settings) throw new AppError(409, 'einvoicing.not_onboarded');
  await repo.upsertSettings(actor.organization_id, { emergency_phase1: on, emergency_phase1_since: on ? now : null, emergency_phase1_by: on ? actor.id : null, updated_by: actor.id });
  await record(actor, meta, 'emergency', { emergency_phase1: { before: settings.emergency_phase1, after: on }, reason: { before: null, after: reason } });
  return getStatus(actor, now);
};

// ---- documents ----------------------------------------------------------------------------------------------------------------------------

/** The chain place is a bigint in the database and a string on the wire (JSON has no bigint). */
const withIcvText = <T extends { icv: bigint }>(document: T) => ({ ...document, icv: String(document.icv) });

export const listDocuments = async (actor: Actor, filter: repo.DocumentFilter) => {
  const { items, total } = await repo.listDocuments(actor.organization_id, filter);
  return { items: items.map(withIcvText), total };
};

export const getDocument = async (actor: Actor, id: string) => {
  const doc = await repo.findDocument(id, actor.organization_id);
  if (!doc) throw new AppError(404, 'einvoicing.document_not_found');
  return withIcvText(doc);
};

/** The signed XML as a file; recorded as an export. The cleared copy, when ZATCA returned one, is the one the buyer is given. */
export const downloadXml = async (actor: Actor, id: string, meta: Meta) => {
  const doc = await repo.findDocumentXml(id, actor.organization_id);
  if (!doc) throw new AppError(404, 'einvoicing.document_not_found');
  const xml = doc.cleared_xml ?? doc.xml;
  const buffer = Buffer.from(xml, 'utf8');
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id ?? undefined,
    user_id: actor.id,
    action: 'export',
    entity_type: ENTITY_TYPE,
    entity_id: doc.id,
    description: 'einvoice.document.xml_download',
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return { stream: Readable.from(buffer), size: buffer.length, mimeType: 'application/xml', fileName: `${doc.kind === 'credit_note' ? 'credit-note' : 'invoice'}-${doc.icv}.xml` };
};

/** Brings a pending document's next attempt to now; a rejected or reported one is left alone. */
export const retryNow = async (actor: Actor, id: string, meta: Meta, now = new Date()) => {
  const doc = await repo.findDocument(id, actor.organization_id);
  if (!doc) throw new AppError(404, 'einvoicing.document_not_found');
  if (doc.status !== 'pending') throw new AppError(409, 'einvoicing.document_not_pending');
  await repo.updateDocument(id, actor.organization_id, { next_attempt_at: now });
  await record(actor, meta, 'document.retry', { document: { before: null, after: id } });
  return getDocument(actor, id);
};
