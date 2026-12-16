import crypto from 'crypto';
import { AppError } from '../../shared/errors';
import { env, isProduction } from '../../config/env';
import { open, seal } from '../../shared/secret-box';
import { INITIAL_PIH } from '../../shared/einvoicing/chain';
import { generateKeyAndCsr } from '../../shared/einvoicing/csr';
import { buildUbl, type UblDocumentInput } from '../../shared/einvoicing/ubl';
import { hashOf, qrOf, signHash, UnreadableCertificate } from '../../shared/einvoicing/xades';
import { sandboxZatcaGateway } from '../../shared/einvoicing/sandbox';
import { zatcaGateway } from '../../shared/einvoicing/zatca-gateway';
import { GatewayRejection, type UnitCredentials, type UnitInvoiceTypes, type ZatcaGateway } from '../../shared/einvoicing/provider';
import * as repo from './clinic-einvoice.repository';
import type { Environment } from './clinic-einvoice.constants';

/**
 * 063 (MVP v1.63 §12 rule 43; spec US1, FR-001..FR-006): the onboarding step machine. It talks to the gateway, seals every secret with `shared/secret-box`
 * and never returns key material. The compliance-check documents are made for the test only: signed with the *compliance* certificate, numbered by a
 * throw-away counter and hash chain, never stored and never touching the unit's production chain (planner review point 5).
 */
export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string | null;
}

type Settings = NonNullable<Awaited<ReturnType<typeof repo.findSettings>>>;

const aad = (organization_id: string, unitId: string, purpose: 'key' | 'compliance' | 'production') => `einvoice:${organization_id}:${unitId}:${purpose}`;

/** The unit's production certificate and secret for the reporting run - the secret box is opened here, with the other secret reads (architecture test), never in the worker. */
export const productionCredentialsOf = async (organization_id: string, unitId: string): Promise<UnitCredentials | null> => {
  const unit = await repo.findUnitSecrets(unitId, organization_id);
  if (!unit?.production_certificate || !unit.production_secret_box) return null;
  return { certificatePem: unit.production_certificate, secret: open(unit.production_secret_box as never, aad(organization_id, unit.id, 'production')) };
};

/** The gateway an environment talks to. `sandbox` never reaches the network; production refuses it unless the pilot flag allows it (as the platform does). */
export const gatewayFor = (environment: Environment): ZatcaGateway => {
  if (environment === 'sandbox') {
    if (isProduction && !env.ALLOW_SANDBOX_EINVOICING) throw new AppError(409, 'einvoicing.sandbox_refused_in_production');
    return sandboxZatcaGateway;
  }
  return zatcaGateway(environment);
};

/** A gateway refusal the user can act on becomes a 422 with ZATCA's own words; an outage becomes 503 and changes nothing. */
const REJECTION_KEYS: Record<GatewayRejection['reason'], string> = {
  otp_invalid: 'einvoicing.otp_invalid',
  otp_expired: 'einvoicing.otp_expired',
  checks_pending: 'einvoicing.compliance_step_failed',
  rejected: 'einvoicing.compliance_step_failed',
  certificate_unreadable: 'einvoicing.certificate_unreadable',
};

const guarded = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof GatewayRejection) {
      throw new AppError(422, REJECTION_KEYS[err.reason], { reason: err.message });
    }
    if (err instanceof AppError) throw err;
    throw new AppError(503, 'einvoicing.gateway_unavailable');
  }
};

/** The tax details ZATCA needs before any contact with it (FR-002); the list names every missing or malformed item. */
export const missingTaxDetails = (s: Settings | null): string[] => {
  const missing: string[] = [];
  if (!s?.vat_number || !/^\d{15}$/.test(s.vat_number)) missing.push('vat_number');
  if (!s?.legal_name?.trim()) missing.push('legal_name');
  for (const field of ['address_building', 'address_street', 'address_district', 'address_city', 'address_postal'] as const) if (!s?.[field]?.trim()) missing.push(field);
  return missing;
};

const invoiceTypesOf = (s: Settings): UnitInvoiceTypes => (s.insurer_share_mode === 'split' ? 'both' : 'simplified');
const csrTypesOf = (types: UnitInvoiceTypes) => (types === 'both' ? '1100' : types === 'standard' ? '1000' : '0100');

const requireSettings = async (organization_id: string): Promise<Settings> => {
  const settings = await repo.findSettings(organization_id);
  const missing = missingTaxDetails(settings);
  if (!settings || missing.length > 0) throw new AppError(422, 'einvoicing.tax_details_incomplete', { fields: missing });
  return settings;
};

const requireUnit = async (organization_id: string, environment: Environment, status: 'registered' | 'compliance' | 'onboarded') => {
  const unit = await repo.findLiveUnit(organization_id, environment);
  if (!unit) throw new AppError(409, 'einvoicing.no_unit');
  if (status === 'onboarded' ? unit.status !== 'onboarded' : unit.status !== status) throw new AppError(409, 'einvoicing.step_out_of_order', { status: unit.status });
  return unit;
};

/** Step: the unit. Makes the key and the CSR; the key is sealed and never leaves. */
export const start = async (actor: Actor) => {
  const settings = await requireSettings(actor.organization_id);
  const environment = settings.environment as Environment;
  if (await repo.findLiveUnit(actor.organization_id, environment)) throw new AppError(409, 'einvoicing.unit_exists');
  const id = crypto.randomUUID();
  const prefix = environment === 'production' ? 'PRD' : environment === 'simulation' ? 'PRE' : 'TST';
  const commonName = `${prefix}-${id.slice(0, 8)}-${settings.vat_number}`;
  const serial = `1-ClinicSystem|2-v1|3-${id}`;
  const types = invoiceTypesOf(settings);
  const { privateKeyPem, csrPem } = generateKeyAndCsr({
    environment,
    commonName,
    serial,
    vatNumber: settings.vat_number!,
    organizationName: settings.legal_name_en?.trim() || settings.legal_name!,
    organizationUnit: settings.legal_name_en?.trim() || settings.legal_name!,
    address: `${settings.address_building} ${settings.address_street} ${settings.address_district} ${settings.address_city} ${settings.address_postal}`,
    businessCategory: 'Healthcare',
    invoiceTypes: csrTypesOf(types),
  });
  return repo.createUnit({
    id,
    organization_id: actor.organization_id,
    environment,
    status: 'registered',
    common_name: commonName,
    serial,
    private_key_box: seal(privateKeyPem, aad(actor.organization_id, id, 'key')) as never,
    csr_pem: csrPem,
    last_hash: INITIAL_PIH,
  });
};

/** Step: the one-time code → the compliance certificate. */
export const complianceCsid = async (actor: Actor, otp: string) => {
  const settings = await requireSettings(actor.organization_id);
  const environment = settings.environment as Environment;
  const unit = await requireUnit(actor.organization_id, environment, 'registered');
  const secrets = await repo.findUnitSecrets(unit.id, actor.organization_id);
  const issued = await guarded(() => gatewayFor(environment).requestComplianceCsid(secrets!.csr_pem, otp, invoiceTypesOf(settings)));
  await repo.updateUnit(unit.id, actor.organization_id, {
    status: 'compliance',
    compliance_certificate: issued.certificatePem,
    compliance_secret_box: seal(issued.secret, aad(actor.organization_id, unit.id, 'compliance')) as never,
    compliance_request_id: issued.requestId,
    compliance_checks: [],
  });
  return repo.findUnitPublic(unit.id, actor.organization_id);
};

/** The documents ZATCA asks for, as test documents (never stored, never in the production chain). */
const checkDocuments = (settings: Settings, types: UnitInvoiceTypes): { name: string; input: Omit<UblDocumentInput, 'icv' | 'pih' | 'uuid'> }[] => {
  const families: ('simplified' | 'standard')[] = types === 'both' ? ['standard', 'simplified'] : [types === 'standard' ? 'standard' : 'simplified'];
  const out: { name: string; input: Omit<UblDocumentInput, 'icv' | 'pih' | 'uuid'> }[] = [];
  for (const family of families) {
    for (const [kind, label] of [['invoice', 'invoice'], ['credit_note', 'credit_note'], ['debit_note', 'debit_note']] as const) {
      out.push({
        name: `${family}_${label}`,
        input: {
          kind,
          subtype: family === 'standard' ? '01' : '02',
          number: `TEST-${family}-${label}`,
          issuedAt: new Date(),
          currency: 'SAR',
          seller: {
            name: settings.legal_name!,
            vatNumber: settings.vat_number,
            crNumber: settings.cr_number,
            address: { street: settings.address_street!, building: settings.address_building!, district: settings.address_district!, city: settings.address_city!, postal: settings.address_postal! },
          },
          buyer: family === 'standard' ? { name: 'Test Buyer', vatNumber: '399999999800003', address: { street: 'Test St', building: '1111', district: 'Test', city: 'Riyadh', postal: '12345' } } : { name: '' },
          lines: [{ id: 1, name: 'Test service', quantity: '1', unitPrice: '100.00', net: '100.00', vatAmount: '15.00', vatRate: '15.00', category: 'S' }],
          taxSubtotals: [{ category: 'S', rate: '15.00', taxable: '100.00', tax: '15.00' }],
          totals: { lineExtension: '100.00', taxExclusive: '100.00', taxInclusive: '115.00', taxTotal: '15.00', payable: '115.00' },
          reference: kind === 'invoice' ? null : 'TEST-REFERENCE',
          reason: kind === 'invoice' ? null : 'Compliance check',
        },
      });
    }
  }
  return out;
};

/**
 * Signing with the certificate the unit holds. A certificate that cannot be parsed is the one failure the operator can
 * fix: it needs a new certificate, not a retry. Saying so is the difference between "ZATCA is down" and "re-issue" (#57).
 */
const signingWith = (identity: { privateKeyPem: string; certificatePem: string }, hash: string, issuedAt: Date) => {
  try {
    return signHash(hash, identity, issuedAt);
  } catch (err) {
    if (err instanceof UnreadableCertificate) {
      // #57: same payload as the issue path, so the screen offers re-issue whoever holds the permission, at either step.
      throw new AppError(422, 'einvoicing.certificate_unreadable', { action: 'reissue', reason: err.reason, fix: ['renew_certificate'] });
    }
    throw err;
  }
};

/** Step: the compliance checks. Answers every check's result; the production step follows only when none is pending. */
export const complianceChecks = async (actor: Actor) => {
  const settings = await requireSettings(actor.organization_id);
  const environment = settings.environment as Environment;
  const unit = await requireUnit(actor.organization_id, environment, 'compliance');
  const secrets = (await repo.findUnitSecrets(unit.id, actor.organization_id))!;
  const creds: UnitCredentials = { certificatePem: secrets.compliance_certificate!, secret: open(secrets.compliance_secret_box as never, aad(actor.organization_id, unit.id, 'compliance')) };
  const privateKeyPem = open(secrets.private_key_box as never, aad(actor.organization_id, unit.id, 'key'));
  const gateway = gatewayFor(environment);

  const results: { name: string; passed: boolean; message?: string }[] = [];
  let pending: string[] = [];
  let counter = 0n;
  let previous = INITIAL_PIH;
  for (const doc of checkDocuments(settings, invoiceTypesOf(settings))) {
    counter += 1n;
    const input: UblDocumentInput = { ...doc.input, uuid: crypto.randomUUID(), icv: counter, pih: previous };
    const hash = hashOf(buildUbl(input));
    const signed = signingWith({ privateKeyPem, certificatePem: creds.certificatePem }, hash, input.issuedAt);
    const qr = qrOf({ sellerName: input.seller.name, vatNumber: input.seller.vatNumber ?? '', issuedAt: input.issuedAt, total: input.totals.taxInclusive, vatTotal: input.totals.taxTotal, signed });
    const xml = buildUbl(input, { extensions: signed.extensions, qr });
    const answer = await guarded(() => gateway.submitComplianceDocument(xml, hash, input.uuid, creds));
    results.push({ name: doc.name, passed: answer.passed || answer.pendingChecks.indexOf(doc.name) === -1, message: answer.message });
    pending = answer.pendingChecks;
    previous = hash;
  }
  // The real gateway names no pending list (ZATCA decides at the production step), so a refused document must also hold the step back.
  const done = pending.length === 0 && results.every((r) => r.passed);
  await repo.updateUnit(unit.id, actor.organization_id, { compliance_checks: results.filter((r) => r.passed).map((r) => r.name) });
  return { passed: done, pending, results };
};

/** Step: the production certificate. */
export const productionCsid = async (actor: Actor) => {
  const settings = await requireSettings(actor.organization_id);
  const environment = settings.environment as Environment;
  const unit = await requireUnit(actor.organization_id, environment, 'compliance');
  const secrets = (await repo.findUnitSecrets(unit.id, actor.organization_id))!;
  const creds: UnitCredentials = { certificatePem: secrets.compliance_certificate!, secret: open(secrets.compliance_secret_box as never, aad(actor.organization_id, unit.id, 'compliance')) };
  const issued = await guarded(() => gatewayFor(environment).requestProductionCsid(secrets.compliance_request_id!, creds));
  await repo.updateUnit(unit.id, actor.organization_id, {
    status: 'onboarded',
    production_certificate: issued.certificatePem,
    production_secret_box: seal(issued.secret, aad(actor.organization_id, unit.id, 'production')) as never,
    production_request_id: issued.requestId,
    certificate_expires_at: issued.expiresAt,
    onboarded_at: new Date(),
  });
  return repo.findUnitPublic(unit.id, actor.organization_id);
};

/** Renewal keeps the unit and its chain: a new key and request, a new certificate; the old certificate keeps signing until the new one is installed. */
export const renew = async (actor: Actor, otp: string) => {
  const settings = await requireSettings(actor.organization_id);
  const environment = settings.environment as Environment;
  const unit = await requireUnit(actor.organization_id, environment, 'onboarded');
  const secrets = (await repo.findUnitSecrets(unit.id, actor.organization_id))!;
  const creds: UnitCredentials = { certificatePem: secrets.production_certificate!, secret: open(secrets.production_secret_box as never, aad(actor.organization_id, unit.id, 'production')) };
  const fresh = generateKeyAndCsr({
    environment,
    commonName: secrets.common_name,
    serial: secrets.serial,
    vatNumber: settings.vat_number!,
    organizationName: settings.legal_name_en?.trim() || settings.legal_name!,
    organizationUnit: settings.legal_name_en?.trim() || settings.legal_name!,
    address: `${settings.address_building} ${settings.address_street} ${settings.address_district} ${settings.address_city} ${settings.address_postal}`,
    businessCategory: 'Healthcare',
    invoiceTypes: csrTypesOf(invoiceTypesOf(settings)),
  });
  const issued = await guarded(() => gatewayFor(environment).renewProductionCsid(fresh.csrPem, otp, creds));
  // Certificate, key and secret change together in one write, so a document is never signed with a key that does not match its certificate.
  await repo.updateUnit(unit.id, actor.organization_id, {
    private_key_box: seal(fresh.privateKeyPem, aad(actor.organization_id, unit.id, 'key')) as never,
    csr_pem: fresh.csrPem,
    production_certificate: issued.certificatePem,
    production_secret_box: seal(issued.secret, aad(actor.organization_id, unit.id, 'production')) as never,
    production_request_id: issued.requestId,
    certificate_expires_at: issued.expiresAt,
  });
  return repo.findUnitPublic(unit.id, actor.organization_id);
};

export const revoke = async (actor: Actor) => {
  const settings = await requireSettings(actor.organization_id);
  const environment = settings.environment as Environment;
  const unit = await repo.findLiveUnit(actor.organization_id, environment);
  if (!unit) throw new AppError(409, 'einvoicing.no_unit');
  await repo.updateUnit(unit.id, actor.organization_id, { status: 'revoked', revoked_at: new Date() });
  return repo.findUnitPublic(unit.id, actor.organization_id);
};
