import fs from 'fs';
import path from 'path';
import { smtpSecurity } from '../../src/shared/mailer';
import { env } from '../../src/config/env';

/** E1 (audit C6-10): patient e-mail and the SMTP password never travel in clear - STARTTLS is required on every port but 465. */
describe('smtpSecurity', () => {
  it('uses implicit TLS on 465 and requires STARTTLS everywhere else', () => {
    expect(smtpSecurity(465)).toEqual({ secure: true });
    for (const port of [25, 587, 2525]) expect(smtpSecurity(port)).toEqual({ secure: false, requireTLS: true });
  });

  it('the platform setting can turn the requirement off for a local relay - never for port 465', () => {
    expect(smtpSecurity(587, false)).toEqual({ secure: false });
    expect(smtpSecurity(465, false)).toEqual({ secure: true });
  });

  it('is required by default', () => {
    expect(env.SMTP_REQUIRE_TLS).toBe(true);
  });

  it('every transport the code builds goes through it: the platform one, a clinic\'s own, and the verifier', () => {
    const src = (file: string) => fs.readFileSync(path.resolve(__dirname, '../../src', file), 'utf8');
    const mailer = src('shared/mailer.ts');
    expect(mailer).toContain('...smtpSecurity(env.SMTP_PORT, env.SMTP_REQUIRE_TLS)');
    expect(mailer).toContain('...smtpSecurity(tenant.port)');
    expect(mailer).not.toMatch(/secure: [a-z.]+ === 465/);
    const channel = src('modules/channel/channel.service.ts');
    expect(channel).toContain('...smtpSecurity(credentials.port)');
    expect(channel).not.toMatch(/secure: [a-z.]+ === 465/);
  });
});
