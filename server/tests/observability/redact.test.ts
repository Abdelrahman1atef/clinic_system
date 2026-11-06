import { redact, stripQuery } from '../../src/shared/redact';

describe('redact (R14, FR-019)', () => {
  it('redacts keys matching the sensitive pattern at any depth', () => {
    const input = {
      password: 'p@ss',
      Authorization: 'Bearer xyz',
      nested: { refresh_token: 'abc', phone: '0501234567', ok: 'fine' },
      list: [{ national_id: '123', clinical_notes: 'complaint: pain' }],
    };
    const out = redact(input) as Record<string, unknown>;
    expect(out.password).toBe('[redacted]');
    expect(out.Authorization).toBe('[redacted]');
    expect((out.nested as Record<string, unknown>).refresh_token).toBe('[redacted]');
    expect((out.nested as Record<string, unknown>).phone).toBe('[redacted]');
    expect((out.nested as Record<string, unknown>).ok).toBe('fine');
    const list = out.list as Record<string, unknown>[];
    expect(list[0].national_id).toBe('[redacted]');
    expect(list[0].clinical_notes).toBe('[redacted]');
  });

  // 063: e-invoicing keys and secrets
  it('redacts the e-invoicing signing material', () => {
    const out = redact({ private_key_box: { ct: 'x' }, compliance_secret_box: 'y', production_secret: 'z', csr_pem: '-----BEGIN', csid: 'c', production_certificate: 'pem', otp: '123456', zatca_message: 'accepted' }) as Record<string, unknown>;
    for (const key of ['private_key_box', 'compliance_secret_box', 'production_secret', 'csr_pem', 'csid', 'production_certificate', 'otp']) expect([key, out[key]]).toEqual([key, '[redacted]']);
    expect(out.zatca_message).toBe('accepted');
  });

  it('truncates strings over 500 characters', () => {
    const long = 'x'.repeat(600);
    const out = redact({ message: long }) as Record<string, unknown>;
    expect((out.message as string).length).toBeLessThanOrEqual(501);
  });

  it('strips the query string from url and path fields', () => {
    const out = redact({ url: '/api/v1/patients?q=secret', path: '/x?a=1' }) as Record<string, unknown>;
    expect(out.url).toBe('/api/v1/patients');
    expect(out.path).toBe('/x');
  });

  it('never throws on a circular structure', () => {
    const obj: Record<string, unknown> = { a: 1 };
    obj.self = obj;
    expect(() => redact(obj)).not.toThrow();
  });

  it('leaves primitives and dates alone', () => {
    expect(redact(42)).toBe(42);
    expect(redact(null)).toBeNull();
    expect(redact(undefined)).toBeUndefined();
    const date = new Date();
    expect(redact(date)).toEqual(date);
  });
});

describe('a bare `name` inside an object that names a person (SEC-11)', () => {
  it('is redacted, at any depth and in an array of people', () => {
    const out = redact({
      patient: { name: 'Sara Hassan', id: 'p1' },
      visit: { guardian: { name: 'Omar Hassan' } },
      doctors: [{ name: 'Dr. Ali' }, { name: 'Dr. Dina' }],
      requested_by_user: { Name: 'Mona' },
    }) as Record<string, any>;
    expect(out.patient).toEqual({ name: '[redacted]', id: 'p1' });
    expect(out.visit.guardian.name).toBe('[redacted]');
    expect(out.doctors).toEqual([{ name: '[redacted]' }, { name: '[redacted]' }]);
    expect(out.requested_by_user.Name).toBe('[redacted]');
  });

  it('leaves the name of a thing alone: a service, a role, a clinic, a plan, a branch', () => {
    const out = redact({ service: { name: 'Scaling' }, role: { name: 'Owner' }, organization: { name: 'Nour Clinic' }, plan: { name: 'Pro' }, name: 'top level' }) as Record<string, any>;
    expect(out.service.name).toBe('Scaling');
    expect(out.role.name).toBe('Owner');
    expect(out.organization.name).toBe('Nour Clinic');
    expect(out.plan.name).toBe('Pro');
    expect(out.name).toBe('top level');
  });
});

describe('stripQuery', () => {
  it('drops everything from the first ? onward', () => {
    expect(stripQuery('/api/v1/x?a=1&b=2')).toBe('/api/v1/x');
    expect(stripQuery('/api/v1/x')).toBe('/api/v1/x');
  });
});
