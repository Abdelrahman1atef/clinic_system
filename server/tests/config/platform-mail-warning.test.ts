import { platformMailWarning } from '../../src/shared/mailer';

/** Audit C7-26: production without SMTP_HOST warns at boot (the alert obs-mail-not-configured counts every dropped mail). */
describe('platform mail warning (C7-26)', () => {
  it('warns in production without an SMTP host, and stays quiet otherwise', () => {
    expect(platformMailWarning({ production: true })).toContain('SMTP_HOST is not set in production');
    expect(platformMailWarning({ production: true, smtpHost: '' })).not.toBeNull();
    expect(platformMailWarning({ production: true, smtpHost: 'smtp.example.test' })).toBeNull();
    expect(platformMailWarning({ production: false })).toBeNull();
  });
});
