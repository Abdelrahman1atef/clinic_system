import { base32Encode, base32Decode, codeAt, generateSecret, otpauthUri, stepOf, verify } from '../../src/shared/totp';

/** 027 T012: RFC 6238 Appendix B vectors (8-digit values truncated to the 6 digits we use), skew and replay. */
const SECRET_SHA1 = base32Encode(Buffer.from('12345678901234567890'));
const SECRET_SHA256 = base32Encode(Buffer.from('12345678901234567890123456789012'));
const SECRET_SHA512 = base32Encode(Buffer.from('1234567890123456789012345678901234567890123456789012345678901234'));

// time (s) -> 8-digit TOTP from the RFC; the last six digits are our 6-digit code.
const VECTORS: Array<[number, string, string, string]> = [
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901'],
  [20000000000, '65353130', '77737706', '47863826'],
];

describe('RFC 6238 Appendix B', () => {
  it.each(VECTORS)('time %i', (time, sha1, sha256, sha512) => {
    const step = stepOf(time * 1000);
    expect(codeAt(SECRET_SHA1, step, 'sha1')).toBe(sha1.slice(-6));
    expect(codeAt(SECRET_SHA256, step, 'sha256')).toBe(sha256.slice(-6));
    expect(codeAt(SECRET_SHA512, step, 'sha512')).toBe(sha512.slice(-6));
  });
});

describe('verify', () => {
  const secret = SECRET_SHA1;
  const now = 1_700_000_000_000;
  const step = stepOf(now);

  it('accepts the current step and returns it', () => {
    expect(verify(secret, codeAt(secret, step), null, now)).toBe(step);
  });

  it('accepts one step either side (clock skew) and refuses two', () => {
    expect(verify(secret, codeAt(secret, step - 1), null, now)).toBe(step - 1);
    expect(verify(secret, codeAt(secret, step + 1), null, now)).toBe(step + 1);
    expect(verify(secret, codeAt(secret, step - 2), null, now)).toBeNull();
    expect(verify(secret, codeAt(secret, step + 2), null, now)).toBeNull();
  });

  it('refuses a replay of the same step and any older step', () => {
    const code = codeAt(secret, step);
    expect(verify(secret, code, step, now)).toBeNull();
    expect(verify(secret, codeAt(secret, step - 1), step, now)).toBeNull();
    expect(verify(secret, codeAt(secret, step + 1), step, now)).toBe(step + 1);
  });

  it('accepts a bigint last step (the database type)', () => {
    expect(verify(secret, codeAt(secret, step), BigInt(step), now)).toBeNull();
    expect(verify(secret, codeAt(secret, step), BigInt(step - 5), now)).toBe(step);
  });

  it('refuses malformed or wrong codes', () => {
    expect(verify(secret, '12345', null, now)).toBeNull();
    expect(verify(secret, '1234567', null, now)).toBeNull();
    expect(verify(secret, 'abcdef', null, now)).toBeNull();
    const wrong = codeAt(secret, step) === '000000' ? '000001' : '000000';
    expect(verify(secret, wrong, null, now)).toBeNull();
  });
});

describe('secrets and URIs', () => {
  it('generates distinct base32 secrets of 20 bytes', () => {
    const a = generateSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateSecret()).not.toBe(a);
    expect(base32Decode(a)).toHaveLength(20);
  });

  it('round-trips base32 and tolerates spaces and case', () => {
    const bytes = Buffer.from('hello world, totp!');
    expect(base32Decode(base32Encode(bytes)).equals(bytes)).toBe(true);
    expect(base32Decode(base32Encode(bytes).toLowerCase().replace(/(.{4})/g, '$1 ')).equals(bytes)).toBe(true);
    expect(() => base32Decode('1!')).toThrow();
  });

  it('builds an otpauth URI for authenticator apps', () => {
    const uri = otpauthUri('ops@platform.test', 'ABC234', 'Clinic Platform');
    expect(uri).toBe(
      'otpauth://totp/Clinic%20Platform:ops%40platform.test?secret=ABC234&issuer=Clinic%20Platform&algorithm=SHA1&digits=6&period=30'
    );
  });
});
