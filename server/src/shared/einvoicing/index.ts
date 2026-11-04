import { timedCall } from '../log/outbound';
import type { EInvoicingProvider } from './provider';
import { sandboxEInvoicing } from './sandbox';

/** 032 (research R8): the configured provider (`EINVOICE_PROVIDER`), each submission timed and logged once. */
let override: EInvoicingProvider | null = null;

export const setEInvoicingProvider = (provider: EInvoicingProvider | undefined) => {
  override = provider ?? null;
};

export const einvoicingProvider = (): EInvoicingProvider => {
  const driver = override ?? sandboxEInvoicing;
  return { name: driver.name, submit: (document, place, prepared) => timedCall('einvoicing', 'submit', () => driver.submit(document, place, prepared)) };
};

export { prepare, typeFor, INITIAL_PIH, documentHash, verifyPrepared } from './chain';
export type { EInvoiceDocument, ChainPlace, PreparedDocument, Party, DocumentLine, EInvoiceType, Submission } from './provider';
export { sandboxZatcaGateway, setSandboxCertificateLifetimeDays, setSandboxFailure, checkNameOf } from './sandbox';
export { generateKeyAndCsr, readOwnCsr } from './csr';
export type { CsrInput, CsrEnvironment, KeyAndCsr } from './csr';
export { GatewayRejection } from './provider';
export type { ZatcaGateway, UnitCredentials, IssuedCertificate, ProductionCertificate, ComplianceResult, GatewayAnswer, UnitInvoiceTypes } from './provider';
export { zatcaGateway } from './zatca-gateway';
export { KSA_TIME_ZONE, ksaStamp } from './ksa-time';
