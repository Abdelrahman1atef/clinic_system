import crypto from 'crypto';
import { env } from '../../config/env';
import { encodeTlv } from './tlv';
import type { ChainPlace, EInvoiceDocument, EInvoiceType, Party, PreparedDocument } from './provider';

/**
 * 032 (MVP v1.27 §25 rule B16; research R8): what our side computes for every platform invoice and credit note — the
 * type (standard when the buyer has a VAT number), the canonical document and its SHA-256 hash, an ECDSA (secp256k1)
 * signature over the hash and the Phase 2 QR (TLV tags 1–9). Until ZATCA onboarding the signing key is a sandbox key
 * (`EINVOICE_SANDBOX_KEY`, or one generated per process) and tag 9 carries the sandbox stamp.
 */
export const INITIAL_PIH = Buffer.from(crypto.createHash('sha256').update('0').digest('hex')).toString('base64');

export const typeFor = (buyer: Party): EInvoiceType => (buyer.vat_number && buyer.vat_number.trim() ? 'standard' : 'simplified');

/** Keys sorted at every level so the same document always hashes the same. */
const canonical = (value: unknown): string => {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
};

export const documentHash = (document: EInvoiceDocument, place: ChainPlace): string =>
  crypto.createHash('sha256').update(canonical({ document, icv: place.icv, pih: place.pih, uuid: place.uuid })).digest('base64');

let generated: { privateKey: crypto.KeyObject; publicKey: crypto.KeyObject } | null = null;

const signingKeys = () => {
  if (env.EINVOICE_SANDBOX_KEY) {
    const privateKey = crypto.createPrivateKey(env.EINVOICE_SANDBOX_KEY);
    return { privateKey, publicKey: crypto.createPublicKey(privateKey) };
  }
  if (!generated) generated = crypto.generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  return generated;
};

/** The hash, its signature and the Phase 2 QR of a document in its chain place. */
export const prepare = (document: EInvoiceDocument, place: ChainPlace): PreparedDocument => {
  const hash = documentHash(document, place);
  const keys = signingKeys();
  const signature = crypto.sign('sha256', Buffer.from(hash, 'base64'), keys.privateKey).toString('base64');
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' });
  const stamp = crypto.createHash('sha256').update(`sandbox-stamp:${publicKey.toString('base64')}`).digest();
  const qr = encodeTlv([
    document.seller.name,
    document.seller.vat_number ?? '',
    document.issued_at.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    document.total,
    document.vat,
    hash,
    Buffer.from(signature, 'base64'),
    publicKey,
    stamp,
  ]);
  return { hash, signature, qr };
};

/** Checks a signature made by `prepare` (tests). */
export const verifyPrepared = (prepared: PreparedDocument): boolean => {
  const keys = signingKeys();
  return crypto.verify('sha256', Buffer.from(prepared.hash, 'base64'), keys.publicKey, Buffer.from(prepared.signature, 'base64'));
};
