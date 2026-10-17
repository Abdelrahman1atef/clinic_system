import crypto from 'crypto';
import { env } from '../../src/config/env';

/**
 * 028 US10: a software WebAuthn authenticator for tests - an ES256 key pair, "none" attestation, user verification on, and a
 * counter the test controls. It builds the JSON a browser would send (`RegistrationResponseJSON` /
 * `AuthenticationResponseJSON`), so the server's verification runs for real. No dependency: a minimal CBOR writer.
 */
const b64 = (buf: Buffer | Uint8Array): string => Buffer.from(buf).toString('base64url');
const sha256 = (data: Buffer | string): Buffer => crypto.createHash('sha256').update(data).digest();

// ---- minimal CBOR (unsigned/negative ints, byte strings, text strings, maps) ------------------------------------------

const head = (major: number, value: number): Buffer => {
  if (value < 24) return Buffer.from([(major << 5) | value]);
  if (value < 256) return Buffer.from([(major << 5) | 24, value]);
  const out = Buffer.alloc(3);
  out[0] = (major << 5) | 25;
  out.writeUInt16BE(value, 1);
  return out;
};

type Cbor = number | string | Buffer | Map<Cbor, Cbor>;
const cbor = (value: Cbor): Buffer => {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  const parts: Buffer[] = [head(5, value.size)];
  for (const [k, v] of value) parts.push(cbor(k), cbor(v));
  return Buffer.concat(parts);
};

export interface AuthenticatorOptions {
  /** Flags: user verification on by default; turn it off to prove the server refuses an unverified user. */
  userVerified?: boolean;
  /** Backup eligible (synced / multi-device) credential. */
  backupEligible?: boolean;
  /** The origin the "browser" reports (defaults to the console's). */
  origin?: string;
}

export class SoftwareAuthenticator {
  readonly credentialId = crypto.randomBytes(32);
  readonly keys = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  counter = 0;
  userVerified: boolean;
  backupEligible: boolean;
  origin: string;
  rpId: string;

  constructor(options: AuthenticatorOptions = {}) {
    this.userVerified = options.userVerified ?? true;
    this.backupEligible = options.backupEligible ?? false;
    this.origin = options.origin ?? new URL(env.ADMIN_URL).origin;
    this.rpId = new URL(env.ADMIN_URL).hostname;
  }

  get id(): string {
    return b64(this.credentialId);
  }

  private flags(attested: boolean): number {
    return 0x01 | (this.userVerified ? 0x04 : 0) | (this.backupEligible ? 0x08 : 0) | (attested ? 0x40 : 0);
  }

  private cosePublicKey(): Buffer {
    const jwk = this.keys.publicKey.export({ format: 'jwk' });
    const key = new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x as string, 'base64url')], [-3, Buffer.from(jwk.y as string, 'base64url')]]);
    return cbor(key);
  }

  private counterBytes(): Buffer {
    const out = Buffer.alloc(4);
    out.writeUInt32BE(this.counter);
    return out;
  }

  /** The `navigator.credentials.create()` answer for a registration challenge. */
  register(challenge: string, overrides: { origin?: string } = {}) {
    const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin: overrides.origin ?? this.origin, crossOrigin: false }));
    const credentialLength = Buffer.alloc(2);
    credentialLength.writeUInt16BE(this.credentialId.length);
    const authData = Buffer.concat([
      sha256(this.rpId), Buffer.from([this.flags(true)]), this.counterBytes(), Buffer.alloc(16), credentialLength, this.credentialId, this.cosePublicKey(),
    ]);
    const attestation = cbor(new Map<Cbor, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key' as const,
      response: { clientDataJSON: b64(clientData), attestationObject: b64(attestation), transports: ['internal' as const] },
      clientExtensionResults: {},
    };
  }

  /** The `navigator.credentials.get()` answer for an authentication challenge; `counter` overrides the next value. */
  assert(challenge: string, options: { counter?: number; origin?: string } = {}) {
    this.counter = options.counter ?? this.counter + 1;
    const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin: options.origin ?? this.origin, crossOrigin: false }));
    const authData = Buffer.concat([sha256(this.rpId), Buffer.from([this.flags(false)]), this.counterBytes()]);
    const signature = crypto.sign('sha256', Buffer.concat([authData, sha256(clientData)]), this.keys.privateKey);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key' as const,
      response: { clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(signature) },
      clientExtensionResults: {},
    };
  }
}
