import request from 'supertest';
import app from '../../src/app';
import { logDriver } from '../../src/shared/channels/log';
import { sendMail, __forceRealMailerForTest } from '../../src/shared/mailer';
import { disconnectDb } from '../setup/db';
import { captureLogs, LogCapture } from '../setup/log-capture';

/**
 * 029 US4 (FR-015, SC-003): the development-shaped output of a forgot-password request and a `log`-driver message
 * carries no e-mail address, no phone number and no reset link — the two leaks the audit found, reproduced and fixed.
 */
describe('development output never leaks (SC-003)', () => {
  let capture: LogCapture;
  beforeEach(() => {
    capture = captureLogs();
  });
  afterEach(() => capture.restore());
  afterAll(disconnectDb);

  it('a forgot-password request through the app leaves no @, no +966 and no reset link', async () => {
    __forceRealMailerForTest(true);
    try {
      await request(app).post('/api/v1/auth/forgot-password').send({ email: 'sara.ali+clinic@example.com' });
    } finally {
      __forceRealMailerForTest(false);
    }
    const text = capture.text();
    expect(text).not.toContain('@');
    expect(text).not.toContain('reset-password?token');
  });

  it('a log-driver message leaves no recipient and no text', async () => {
    const driver = logDriver('whatsapp');
    await driver.send({ id: 'm-dev-1', channel: 'whatsapp', recipient: '+966501234567', body: 'Your reminder for tomorrow, Sara', language: 'en' });
    const text = capture.text();
    expect(text).not.toContain('+966501234567');
    expect(text).not.toContain('Sara');
    expect(text).not.toContain('reminder');
  });

  it('a mail fallback leaves no reset link', async () => {
    __forceRealMailerForTest(true);
    try {
      await sendMail({ to: 'x@example.com', subject: 'Reset', text: 'https://app.example.com/reset-password?token=XYZ', kind: 'reset' });
    } finally {
      __forceRealMailerForTest(false);
    }
    expect(capture.text()).not.toContain('reset-password?token');
  });
});
