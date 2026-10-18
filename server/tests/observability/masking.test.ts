import { redact, maskValues } from '../../src/shared/redact';

/** 029 US4 (FR-012, R13): the masking list covers the full set the audit found missing, by key and by value. */
describe('masking (FR-012, R13)', () => {
  const SENSITIVE_KEYS: Record<string, string> = {
    recipient: '0501234567', to: 'patient@example.com', subject: 'Your appointment', text: 'see you Monday',
    html: '<p>hi</p>', content: 'hello', preview: 'preview text', code: '482913', otp: '482913',
    recovery_code: 'ABCD-1234', hand_off_code: 'XYZ123', card_number: '4111111111111111', cvv: '123', iban: 'SA0000000000000000000000',
    api_key: 'sk_live_abc', credential: 'secret', first_name: 'Sara', last_name: 'Ali', middle_name: 'Noor', full_name: 'Sara Ali',
    name_ar: 'سارة', patient_name: 'Sara Ali', address: '123 Main St', date_of_birth: '1990-01-01', dob: '1990-01-01',
  };

  it.each(Object.entries(SENSITIVE_KEYS))('redacts the key "%s" at any depth and case', (key, value) => {
    const out = redact({ nested: { [key.toUpperCase()]: value } }) as Record<string, Record<string, unknown>>;
    expect(out.nested[key.toUpperCase()]).toBe('[redacted]');
  });

  it('masks an e-mail address inside a plain string', () => {
    expect(maskValues('contact sara.ali+clinic@example.co at once')).toBe('contact [redacted:email] at once');
  });

  it('masks an international phone number inside a plain string', () => {
    expect(maskValues('call +966 50 123 4567 now')).toContain('[redacted:phone]');
    expect(maskValues('call 0501234567 now')).toContain('[redacted:phone]');
  });

  it('masks a Saudi national id / iqama', () => {
    expect(maskValues('id 1234567890 on file')).toBe('id [redacted:national_id] on file');
    expect(maskValues('id 2234567890 on file')).toBe('id [redacted:national_id] on file');
  });

  it('masks a card number that passes Luhn, leaves one that fails', () => {
    expect(maskValues('card 4111111111111111 charged')).toBe('card [redacted:card] charged');
    expect(maskValues('card 4111111111111112 charged')).toBe('card 4111111111111112 charged');
  });

  it('masks a JWT', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    expect(maskValues(`token ${jwt} expired`)).toBe('token [redacted:jwt] expired');
  });

  it('masks a token/code/key/secret URL parameter, keeping the name', () => {
    expect(maskValues('https://app.example.com/reset-password?token=abc123XYZ')).toBe('https://app.example.com/reset-password?token=[redacted]');
    expect(maskValues('?code=482913&other=1')).toBe('?code=[redacted]&other=1');
  });

  it('leaves uuids and ordinary counts untouched', () => {
    const uuid = '0d400053-e556-47e0-a37a-9beae45d011a';
    expect(maskValues(`id ${uuid} count 42`)).toBe(`id ${uuid} count 42`);
    expect(maskValues('2026-10-18T09:14:03.512Z')).toBe('2026-10-18T09:14:03.512Z');
  });

  it('scans the message field itself, not only data fields', () => {
    const out = redact({ message: 'failed to notify patient at sara.ali@example.com' }) as Record<string, unknown>;
    expect(out.message).not.toContain('@');
    expect(out.message).toContain('[redacted:email]');
  });
});
